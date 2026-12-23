// The dashboard: the page in public/ and the two JSON routes it uses.
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import express, { Router } from "express";
import { formatXlm } from "./money.js";
import { countedToday, findVendor, sumAmounts } from "./policy.js";
import { nowSeconds } from "./time.js";
import { MODES } from "./vendor.js";
export function createDashboard({ agent, journal, policy, backend }) {
  const router = Router();
  router.get("/api/state", (req, res) => {
    const counted = countedToday(journal.escrows());
    res.json({
      now: nowSeconds(),
      backend,
      limits: {
        perCall: formatXlm(policy.maxPerCall),
        perDay: formatXlm(policy.maxPerDay),
        vendors: policy.approvedVendors.map(({ name }) => name),
      },
      today: {
        spent: formatXlm(sumAmounts(counted)),
        locked: formatXlm(sumAmounts(journal.escrows().filter(({ status }) => status === "locked"))),
        escrows: counted.map(({ status, amount }) => ({ status, amount: formatXlm(amount) })),
      },
      purchases: journal.all().map(toRow).reverse(),
    });
  });
  router.post("/api/buy", express.json(), async (req, res) => {
    const mode = req.body?.mode;
    if (!MODES.includes(mode)) return res.status(400).json({ error: `mode must be one of: ${MODES.join(", ")}` });
    const { outcome, message } = await agent.buy({ mode });
    res.json({ outcome, message });
  });
  router.use(express.static(join(dirname(fileURLToPath(import.meta.url)), "../public")));
  function toRow({ escrow, verdict, settleError }) {
    const { id, vendor, amount, status, createdAt, deadline, lockTx, settleTx } = escrow;
    return {
      id,
      vendor: findVendor(policy, vendor)?.name ?? vendor,
      amount: formatXlm(amount),
      status,
      createdAt,
      deadline,
      lockTx,
      settleTx,
      detail: verdict?.detail ?? null,
      proofHash: verdict?.proofHash ?? null,
      response: verdict?.response ?? null,
      settleError,
    };
  }
  return router;
}