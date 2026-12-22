// Demo vendor API. One free endpoint says what a call costs. One paid endpoint
// sells an XLM-USD quote, which is a fixed sample value and not a live price.
//
//   GET /price               the offer: price and the delivery rule we promise to meet
//   GET /quote?mode=ok       delivers
//   GET /quote?mode=fail     answers HTTP 502
//   GET /quote?mode=silent   never answers
//
// GET /quote needs the header "x-salt-escrow: <escrow id>". The vendor looks
// that escrow up before it does any work, and one escrow buys one call.
import { Router } from "express";
import { hashRule, sha256 } from "./delivery-rule.js";
import { toStroops } from "./money.js";
import { nowSeconds } from "./time.js";

export const MODES = ["ok", "fail", "silent"];

const PRICE = "0.05";
const DELIVERY_RULE = {
  status: 200,
  equals: { symbol: "XLM-USD" },
  types: { price: "number", asOf: "string" },
};

export function createVendor({ account, escrow }) {
  const offer = { vendor: account, price: PRICE, asset: "XLM", deliveryRule: DELIVERY_RULE };
  const used = new Set(); // escrows that have already bought a call

  /** Why this escrow does not pay for a call, or null if it does. */
  async function paymentProblem(id) {
    if (!id) return "Send the id of a locked escrow in the x-salt-escrow header.";
    const found = await escrow.getEscrow(id);
    if (!found) return "There is no such escrow.";
    if (found.status !== "locked") return `This escrow is already ${found.status}.`;
    if (found.vendor !== account) return "This escrow pays a different vendor.";
    if (BigInt(found.amount) !== toStroops(PRICE)) return "This escrow amount does not exactly match the price.";
    if (found.ruleHash !== hashRule(DELIVERY_RULE)) return "This escrow is pinned to a different delivery rule.";
    if (found.deadline <= nowSeconds()) return "This escrow is past its deadline.";
    if (used.has(id)) return "This escrow has already been used for a call.";
    return null;
  }

  const router = Router();

  router.get("/price", (req, res) => {
    res.json(offer);
  });

  router.get("/quote", async (req, res) => {
    const { mode = "ok" } = req.query;
    if (!MODES.includes(mode)) return res.status(400).json({ error: `mode must be one of: ${MODES.join(", ")}` });

    const escrowId = req.get("x-salt-escrow");
    const problem = await paymentProblem(escrowId);
    if (problem) return res.status(402).json({ error: problem, offer });
    used.add(escrowId);

    if (mode === "silent") return; // The agent gives up at the escrow's deadline.
    if (mode === "fail") return res.status(502).json({ error: "Demo failure: no quote available." });

    const body = JSON.stringify({
      escrowId,
      symbol: "XLM-USD",
      price: 0.42,
      asOf: new Date().toISOString(),
      note: "Fixed sample value, not a live price.",
    });
    res.set("x-salt-response-hash", sha256(body)).type("json").send(body);
  });

  return router;
}
