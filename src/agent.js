// The agent client. buy() makes one purchase in six steps:
//
//   1. read the vendor's price
//   2. check the owner's limits
//   3. lock the payment in escrow
//   4. call the paid API
//   5. check the response against the delivery rule
//   6. release the payment to the vendor, or refund it
//
// settleLeftovers() finishes purchases that buy() could not: SALT was stopped
// halfway, or a release or refund did not go through.
import { checkDelivery, hashRule } from "./delivery-rule.js";
import { formatXlm, toStroops } from "./money.js";
import { countedToday, findVendor, policyProblem, sumAmounts } from "./policy.js";
import { nowSeconds } from "./time.js";

const PRICE_TIMEOUT_MS = 5000;

export function createAgent({ account, vendorUrl, escrow, policy, journal, deadlineSeconds }) {
  const inProgress = new Set(); // ids of escrows a buy() call is working on
  let lastLock = Promise.resolve();
  let settling = false;

  /**
   * @param {{ mode?: string, onStep?: (name: string, text: string) => void }} options
   *   `mode` tells the demo vendor how to behave.
   * @returns {Promise<{ outcome: "released" | "refunded" | "blocked" | "pending", message: string, data?: object }>}
   *   "blocked" means no escrow was created. "pending" means the decision is made
   *   but the release or refund has not gone through yet; it will be retried.
   */
  async function buy({ mode = "ok", onStep = () => {} } = {}) {
    // 1. Price
    let offer;
    try {
      offer = await readOffer();
    } catch (error) {
      return { outcome: "blocked", message: `Could not read the vendor's price: ${error.message}.` };
    }
    onStep("price", `${formatXlm(offer.amount)} XLM, asked by ${offer.vendor}`);

    // 2 and 3. Limits and lock. Purchases take turns here, otherwise two of them
    // could check the daily cap at the same moment and both fit under it.
    const turn = lastLock.then(() => checkAndLock(offer));
    lastLock = turn.catch(() => {});
    const { purchase, problem } = await turn;
    if (problem) return { outcome: "blocked", message: problem };
    const { id, deadline } = purchase.escrow;
    onStep("locked", `${formatXlm(offer.amount)} XLM in escrow ${id}, vendor has ${deadline - nowSeconds()} s`);

    try {
      // 4 and 5. Call and check. The verdict is saved before any money moves, so
      // a crash right here can't turn a good delivery into a refund.
      const verdict = await callAndCheck(purchase.escrow, mode);
      journal.update(purchase, { verdict });
      onStep("checked", verdict.proofHash ? `${verdict.detail} sha256 ${verdict.proofHash}` : verdict.detail);

      // 6. Release or refund
      await settle(purchase);
    } finally {
      inProgress.delete(id);
    }
    return describe(purchase);
  }

  async function readOffer() {
    const response = await fetch(`${vendorUrl}/price`, { signal: AbortSignal.timeout(PRICE_TIMEOUT_MS) });
    if (!response.ok) throw new Error(`the vendor answered HTTP ${response.status}`);
    const { vendor, price, asset, deliveryRule } = await response.json();
    const amount = toStroops(price);
    if (amount === 0n) throw new Error("the price is zero");
    if (asset !== "XLM") throw new Error("the price is not in XLM");
    if (typeof vendor !== "string" || !deliveryRule) throw new Error("the offer is incomplete");
    return { vendor, amount, deliveryRule };
  }

  async function checkAndLock({ vendor, amount, deliveryRule }) {
    const spentToday = sumAmounts(countedToday(journal.escrows()));
    const problem = policyProblem(policy, { vendor, amount, deliveryRule }, spentToday);
    if (problem) return { problem };

    let locked;
    try {
      locked = await escrow.createEscrow({
        buyer: account,
        vendor,
        amount: amount.toString(),
        ruleHash: hashRule(deliveryRule),
        deadline: Math.ceil(Date.now() / 1000) + deadlineSeconds,
      });
    } catch (error) {
      return { problem: `The escrow was not created: ${error.message}` };
    }
    inProgress.add(locked.id);
    return { purchase: journal.add(locked) };
  }

  /** @returns {Promise<import("./journal.js").Verdict>} */
  async function callAndCheck({ id, vendor, deadline }, mode) {
    let response;
    let body;
    try {
      response = await fetch(`${vendorUrl}/quote?mode=${encodeURIComponent(mode)}`, {
        headers: { "x-salt-escrow": id },
        signal: AbortSignal.timeout(Math.max(0, deadline * 1000 - Date.now())),
      });
      body = Buffer.from(await response.arrayBuffer());
    } catch (error) {
      return error.name === "TimeoutError" ? timedOut() : notDelivered("unreachable", "The connection to the vendor failed.");
    }

    if (nowSeconds() >= deadline) return timedOut();
    const claimedHash = response.headers.get("x-salt-response-hash");
    const { deliveryRule } = findVendor(policy, vendor);
    const { problem, proofHash } = checkDelivery(deliveryRule, id, { status: response.status, body, claimedHash });
    const evidence = { proofHash, response: body.toString("utf8") };
    return problem
      ? { ...notDelivered("rule_failed", problem), ...evidence }
      : { delivered: true, detail: "The response matches the delivery rule.", reason: null, ...evidence };
  }

  async function settle(purchase) {
    const { escrow: { id }, verdict } = purchase;
    try {
      const settled = verdict.delivered
        ? await escrow.release(id, verdict.proofHash)
        : await escrow.refund(id, verdict.reason);
      journal.update(purchase, { escrow: settled, settleError: null });
    } catch (error) {
      journal.update(purchase, { settleError: error.message });
    }
  }

  async function settleLeftovers() {
    if (settling) return;
    settling = true;
    try {
      for (const purchase of journal.all()) {
        const { id, status } = purchase.escrow;
        if (status !== "locked" || inProgress.has(id)) continue;

        const current = await escrow.getEscrow(id);
        if (!current) continue;
        journal.update(purchase, { escrow: current });
        if (current.status !== "locked") continue;

        if (!purchase.verdict) {
          if (nowSeconds() < current.deadline) continue;
          journal.update(purchase, { verdict: timedOut() });
        } else if (purchase.verdict.delivered && nowSeconds() >= current.deadline) {
          journal.update(purchase, { verdict: timedOut() });
        }
        await settle(purchase);
      }
    } finally {
      settling = false;
    }
  }

  return { buy, settleLeftovers };
}

function notDelivered(reason, detail) {
  return { delivered: false, detail, reason, proofHash: null, response: null };
}

function timedOut() {
  return notDelivered("timeout", "The vendor did not answer before the deadline.");
}

function describe({ escrow, verdict, settleError }) {
  const amount = `${formatXlm(escrow.amount)} XLM`;
  if (escrow.status === "released") {
    return { outcome: "released", message: `${amount} released to ${escrow.vendor}.`, data: JSON.parse(verdict.response) };
  }
  if (escrow.status === "refunded") {
    return { outcome: "refunded", message: `${amount} refunded to ${escrow.buyer}. ${verdict.detail}` };
  }
  const action = verdict.delivered ? "release" : "refund";
  return { outcome: "pending", message: `The ${action} of ${amount} has not gone through yet and will be retried: ${settleError}` };
}
