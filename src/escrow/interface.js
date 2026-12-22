// The escrow interface.
//
// The agent, the vendor and the dashboard only touch an escrow through these
// four calls. Two backends implement them: local.js (simulated, works today)
// and stellar.js (Stellar testnet, Soroban contract).
//
//   createEscrow({ buyer, vendor, amount, ruleHash, deadline }) -> Promise<Escrow>
//   release(id, proofHash)                                      -> Promise<Escrow>
//   refund(id, reason)                                          -> Promise<Escrow>
//   getEscrow(id)                                               -> Promise<Escrow | null>
//
// An escrow starts "locked", moves once to "released" or "refunded", and never
// moves again.

/**
 * What createEscrow takes.
 *
 * @typedef {object} NewEscrow
 * @property {string} buyer     Account that pays (the agent).
 * @property {string} vendor    Account that is paid on release.
 * @property {string} amount    Whole stroops as digits: "500000" is 0.05 XLM.
 * @property {string} ruleHash  SHA-256 of the agreed delivery rule, 64 hex characters.
 * @property {number} deadline  Unix seconds. The vendor has to answer before this.
 */

/**
 * What every call returns: the NewEscrow fields plus the state.
 *
 * @typedef {NewEscrow & {
 *   id: string,
 *   status: "locked" | "released" | "refunded",
 *   createdAt: number,
 *   settledAt: number | null,
 *   proofHash: string | null,
 *   refundReason: RefundReason | null,
 *   lockTx: string | null,
 *   settleTx: string | null,
 * }} Escrow
 *
 * createdAt and settledAt are Unix seconds.
 * proofHash is the SHA-256 of the vendor's raw response, 64 hex characters, set by release.
 * lockTx and settleTx are Stellar transaction hashes. They are null when there
 * is no transaction. Never put a made-up value in them.
 */

/** @typedef {"rule_failed" | "timeout" | "unreachable"} RefundReason */
export const REFUND_REASONS = [
  "rule_failed", // the vendor answered, but the answer broke the delivery rule
  "timeout", //     no complete answer before the deadline
  "unreachable", // the connection to the vendor failed
];

/** @typedef {"BAD_INPUT" | "NOT_FOUND" | "NOT_LOCKED" | "EXPIRED" | "NOT_WIRED"} EscrowErrorCode */
export class EscrowError extends Error {
  /**
   * @param {EscrowErrorCode} code
   * @param {string} message
   */
  constructor(code, message) {
    super(message);
    this.name = "EscrowError";
    this.code = code;
  }
}

/** Input checks both backends can share. They throw BAD_INPUT. */
export function assertNewEscrow({ buyer, vendor, amount, ruleHash, deadline }, now) {
  assertInput(buyer && vendor, "buyer and vendor are required");
  assertInput(typeof amount === "string" && /^[1-9]\d*$/.test(amount), "amount must be a positive number of stroops, as a string of digits");
  assertHash("ruleHash", ruleHash);
  assertInput(Number.isInteger(deadline) && deadline > now, "deadline must be in the future, in Unix seconds");
}

export function assertHash(name, value) {
  assertInput(/^[0-9a-f]{64}$/.test(value), `${name} must be 64 hex characters`);
}

export function assertRefundReason(reason) {
  assertInput(REFUND_REASONS.includes(reason), `reason must be one of: ${REFUND_REASONS.join(", ")}`);
}

function assertInput(ok, message) {
  if (!ok) throw new EscrowError("BAD_INPUT", message);
}
