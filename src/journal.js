// The agent's own record of its purchases. The escrow interface has no "list"
// call, so this is how SALT knows which escrows to show, to count against the
// daily cap and to finish after a restart.
import { readJson, writeJson } from "./json-file.js";

/**
 * @typedef {object} Purchase
 * @property {import("./escrow/interface.js").Escrow} escrow  Last state read from the escrow backend.
 * @property {Verdict | null} verdict     What the agent decided. null while it waits for the vendor.
 * @property {string | null} settleError  Why the last release or refund attempt failed.
 */

/**
 * @typedef {object} Verdict
 * @property {boolean} delivered
 * @property {string} detail                One sentence for people.
 * @property {string | null} proofHash      SHA-256 of the raw response, if there was one.
 * @property {import("./escrow/interface.js").RefundReason | null} reason  Set when not delivered.
 * @property {string | null} response       The raw response, kept so the hash can be checked later.
 */

/** @param {string | null} file  Without a file, the journal lives in memory only. */
export function createJournal(file = null) {
  /** @type {Purchase[]} */
  const purchases = readJson(file, []);

  return {
    all: () => purchases,
    escrows: () => purchases.map(({ escrow }) => escrow),

    add(escrow) {
      const purchase = { escrow, verdict: null, settleError: null };
      purchases.push(purchase);
      writeJson(file, purchases);
      return purchase;
    },

    /** Saves changes to a purchase. Known transaction hashes are kept when a newer read has none. */
    update(purchase, { escrow = purchase.escrow, ...changes }) {
      const { lockTx, settleTx } = purchase.escrow;
      Object.assign(purchase, changes, {
        escrow: { ...escrow, lockTx: escrow.lockTx ?? lockTx, settleTx: escrow.settleTx ?? settleTx },
      });
      writeJson(file, purchases);
    },
  };
}
