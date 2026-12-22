// SALT agent client: caps -> lock escrow -> call vendor -> verify -> settle.
import { createEscrow, release, refund, hashResponse } from "./escrow.js";

const BASE = process.env.VENDOR_URL || "http://localhost:8787";
const CAPS = { maxPerCall: 0.10, maxPerDay: 1.00, approvedVendors: ["demo-vendor"] };
let spentToday = 0;

async function runScenario(mode) {
  const { price, vendor } = await (await fetch(`${BASE}/price`)).json();
  if (!CAPS.approvedVendors.includes(vendor)) throw new Error("vendor not approved");
  if (price > CAPS.maxPerCall) throw new Error("over per-call cap");
  if (spentToday + price > CAPS.maxPerDay) throw new Error("over daily cap");

  const escrow = await createEscrow({
    buyer: "agent-wallet", vendor, amount: price,
    deliveryRule: "response has symbol and numeric price", deadlineMs: 3000,
  });
  console.log(`[${mode}] escrow locked ${escrow.id.slice(0, 8)} amount=${price}`);

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3000);
    const resp = await fetch(`${BASE}/quote?mode=${mode}`, { signal: ctrl.signal });
    clearTimeout(timer);
    const body = await resp.json().catch(() => ({}));
    const delivered = resp.ok && typeof body.symbol === "string" && typeof body.price === "number";
    if (delivered) {
      const e = await release(escrow.id, hashResponse(body));
      spentToday += price;
      console.log(`[${mode}] DELIVERED -> released to vendor tx=${e.txHash}`);
    } else {
      const e = await refund(escrow.id, "delivery rule failed");
      console.log(`[${mode}] FAILED -> refunded to agent tx=${e.txHash}`);
    }
  } catch {
    const e = await refund(escrow.id, "timeout: no answer before deadline");
    console.log(`[${mode}] TIMEOUT -> refunded to agent tx=${e.txHash}`);
  }
}

for (const mode of ["ok", "fail", "silent"]) await runScenario(mode);
console.log(`spent today=${spentToday.toFixed(2)} cap=${CAPS.maxPerDay}`);
