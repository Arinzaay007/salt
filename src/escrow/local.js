// SIMULATED escrow. No network, no wallet, no real or testnet money.
//
// It follows the same rules the Soroban contract has to enforce, so the rest of
// SALT can be built and tested before the contract exists. There are no
// transactions here, so lockTx and settleTx are always null.
import { readJson, writeJson } from "../json-file.js";
import { nowSeconds } from "../time.js";
import { assertHash, assertNewEscrow, assertRefundReason, EscrowError } from "./interface.js";

/** @param {{ file?: string | null }} options  Without a file, escrows live in memory only. */
export function createLocalEscrow({ file = null } = {}) {
  const escrows = new Map(readJson(file, []).map((escrow) => [escrow.id, escrow]));

  function save(escrow) {
    escrows.set(escrow.id, escrow);
    writeJson(file, [...escrows.values()]);
    return { ...escrow };
  }

  function settle(id, change) {
    const escrow = escrows.get(id);
    if (!escrow) throw new EscrowError("NOT_FOUND", `There is no escrow ${id}.`);
    if (escrow.status !== "locked") throw new EscrowError("NOT_LOCKED", `Escrow ${id} is already ${escrow.status}.`);
    return save({ ...escrow, ...change, settledAt: nowSeconds() });
  }

  return {
    backend: "local",

    async createEscrow({ buyer, vendor, amount, ruleHash, deadline }) {
      const createdAt = nowSeconds();
      assertNewEscrow({ buyer, vendor, amount, ruleHash, deadline }, createdAt);
      return save({
        id: `local-${escrows.size + 1}`,
        buyer,
        vendor,
        amount,
        ruleHash,
        deadline,
        status: "locked",
        createdAt,
        settledAt: null,
        proofHash: null,
        refundReason: null,
        lockTx: null,
        settleTx: null,
      });
    },

    async release(id, proofHash) {
      assertHash("proofHash", proofHash);
      const escrow = escrows.get(id);
      if (!escrow) throw new EscrowError("NOT_FOUND", `There is no escrow ${id}.`);
      if (escrow.status !== "locked") throw new EscrowError("NOT_LOCKED", `Escrow ${id} is already ${escrow.status}.`);
      if (nowSeconds() >= escrow.deadline) throw new EscrowError("EXPIRED", `Escrow ${id} passed its deadline; refund it instead.`);
      return settle(id, { status: "released", proofHash });
    },

    async refund(id, reason) {
      assertRefundReason(reason);
      return settle(id, { status: "refunded", refundReason: reason });
    },

    async getEscrow(id) {
      const escrow = escrows.get(id);
      return escrow ? { ...escrow } : null;
    },
  };
}
