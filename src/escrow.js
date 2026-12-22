// SALT escrow interface.
// Local in-memory implementation for the demo; the Soroban contract on
// Stellar testnet implements the same interface (see contracts/).
// Interface: createEscrow, release, refund, getEscrow, listEscrows.
import { randomUUID, createHash } from "node:crypto";

const escrows = new Map();

export function hashResponse(body) {
  return createHash("sha256").update(JSON.stringify(body)).digest("hex");
}

export async function createEscrow({ buyer, vendor, amount, deliveryRule, deadlineMs }) {
  const id = randomUUID();
  const escrow = {
    id, buyer, vendor, amount, deliveryRule,
    deadline: Date.now() + deadlineMs,
    status: "locked", txHash: null, createdAt: new Date().toISOString(),
  };
  escrows.set(id, escrow);
  return escrow;
}

export async function release(id, proofHash) {
  const e = escrows.get(id);
  if (!e || e.status !== "locked") throw new Error("escrow not locked");
  e.status = "released"; e.proofHash = proofHash;
  e.txHash = "local-demo-" + id.slice(0, 8);
  return e;
}

export async function refund(id, reason) {
  const e = escrows.get(id);
  if (!e || e.status !== "locked") throw new Error("escrow not locked");
  e.status = "refunded"; e.refundReason = reason;
  e.txHash = "local-demo-" + id.slice(0, 8);
  return e;
}

export async function getEscrow(id) { return escrows.get(id) ?? null; }
export async function listEscrows() { return [...escrows.values()]; }
