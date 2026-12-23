// The owner's limits, read from policy.json: most per call, most per day, which
// vendors may be paid, and what each of them has to deliver.
import { readFileSync } from "node:fs";
import { assertRule, hashRule } from "./delivery-rule.js";
import { formatXlm, toStroops } from "./money.js";
import { nowSeconds, utcDay } from "./time.js";

/** Reads and checks policy.json. A missing or misspelt limit stops the app; it never means "no limit". */
export function loadPolicy(file) {
  return parsePolicy(JSON.parse(readFileSync(file, "utf8")));
}

/** Checks an already-parsed policy object (serverless bundles import the JSON). */
export function parsePolicy(raw) {
  const amount = (field) => {
    try {
      return toStroops(raw[field]);
    } catch {
      throw new Error(`policy.json: "${field}" must be an XLM amount in quotes, like "0.10".`);
    }
  };
  if (!Array.isArray(raw.approvedVendors)) throw new Error('policy.json: "approvedVendors" must be a list.');
  for (const { name, account, deliveryRule } of raw.approvedVendors) {
    if (!name || !account) throw new Error("policy.json: every approved vendor needs a name and an account.");
    try {
      assertRule(deliveryRule);
    } catch (error) {
      throw new Error(`policy.json: vendor "${name}": ${error.message}.`);
    }
  }
  return {
    maxPerCall: amount("maxPerCall"),
    maxPerDay: amount("maxPerDay"),
    approvedVendors: raw.approvedVendors,
  };
}

export function findVendor(policy, account) {
  return policy.approvedVendors.find((vendor) => vendor.account === account);
}

/**
 * The escrows that count against today's cap: locked and released, not refunded.
 * An escrow counts for the UTC day it was locked on.
 */
export function countedToday(escrows, now = nowSeconds()) {
  return escrows.filter(({ status, createdAt }) => status !== "refunded" && utcDay(createdAt) === utcDay(now));
}

/** Total of a list of escrows, in stroops. */
export function sumAmounts(escrows) {
  return escrows.reduce((sum, { amount }) => sum + BigInt(amount), 0n);
}

/**
 * Why this purchase is not allowed, or null if it is.
 *
 * @param {{ vendor: string, amount: bigint, deliveryRule: object }} offer
 * @param {bigint} spentToday  Stroops already locked or released today.
 */
export function policyProblem(policy, offer, spentToday) {
  const vendor = findVendor(policy, offer.vendor);
  if (!vendor) return `${offer.vendor} is not an approved vendor.`;
  if (hashRule(offer.deliveryRule) !== hashRule(vendor.deliveryRule)) {
    return `${vendor.name} is offering a different delivery rule from the one the owner approved.`;
  }
  if (offer.amount > policy.maxPerCall) {
    return `${formatXlm(offer.amount)} XLM is over the ${formatXlm(policy.maxPerCall)} XLM limit per call.`;
  }
  const total = spentToday + offer.amount;
  if (total > policy.maxPerDay) {
    return `This would bring today to ${formatXlm(total)} XLM, over the ${formatXlm(policy.maxPerDay)} XLM limit per day.`;
  }
  return null;
}
