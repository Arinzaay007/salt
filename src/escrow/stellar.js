// =============================================================================
//  DEMON: THIS IS THE FILE TO WIRE
// =============================================================================
//
// Stellar testnet escrow. NOT WIRED YET. Every call throws, so starting SALT
// with SALT_ESCROW=stellar stops with a clear message instead of pretending.
//
// Fill in the four calls below and the rest of SALT works unchanged. The agent,
// the vendor and the dashboard only know this interface. The types are in
// interface.js and the contract side is described in contracts/README.md.
//
// What the app relies on:
//   - Testnet only. Passphrase: "Test SDF Network ; September 2015".
//   - Keys come from environment variables. Never write one in this repo.
//   - Resolve once the transaction has succeeded on-chain, not when it was sent.
//   - createEscrow: throw only when you are sure no money was locked. SALT takes a
//     throw as "nothing was bought" and never looks for that escrow again.
//   - release and refund: if you can't tell whether it worked, throw. SALT reads
//     the escrow again about a second later and retries only if it is still locked.
//   - Throw EscrowError with the codes in interface.js.
//
// SDK notes (@stellar/stellar-sdk 17.5, contract.Client):
//   - i128 and u64 are bigint, BytesN<32> is Uint8Array, Option is value | null.
//     The app wants strings of digits, hex strings and plain numbers (seconds).
//   - The transaction hash is on what signAndSend() returns:
//     sent.sendTransactionResponse.hash
//
// Done when this passes:  SALT_ESCROW=stellar npm run test:escrow
// =============================================================================
import { EscrowError } from "./interface.js";

export async function createStellarEscrow() {
  // TODO(demon): read the settings from process.env and build the client here.

  return {
    backend: "stellar",

    /**
     * Move `amount` from the buyer into the contract. Signed by the buyer.
     *
     * @param {import("./interface.js").NewEscrow} input
     * @returns {Promise<import("./interface.js").Escrow>} status "locked", lockTx set
     */
    async createEscrow({ buyer, vendor, amount, ruleHash, deadline }) {
      throw notWired(); // TODO(demon)
    },

    /**
     * Pay the vendor. Signed by the buyer, who has checked the response.
     *
     * @param {string} id
     * @param {string} proofHash  SHA-256 of the raw response, 64 hex characters
     * @returns {Promise<import("./interface.js").Escrow>} status "released", settleTx set
     * @throws {EscrowError} NOT_FOUND, or NOT_LOCKED if it is already settled
     */
    async release(id, proofHash) {
      throw notWired(); // TODO(demon)
    },

    /**
     * Give the money back to the buyer. The buyer may do this at any time while
     * the escrow is locked. After the deadline anyone may, so money can't get stuck.
     *
     * @param {string} id
     * @param {import("./interface.js").RefundReason} reason
     * @returns {Promise<import("./interface.js").Escrow>} status "refunded", settleTx set
     * @throws {EscrowError} NOT_FOUND, or NOT_LOCKED if it is already settled
     */
    async refund(id, reason) {
      throw notWired(); // TODO(demon)
    },

    /**
     * Read an escrow. Must work without a secret key, because the vendor calls it
     * too. lockTx and settleTx may be null here: the app keeps the hashes that
     * createEscrow, release and refund returned.
     *
     * @param {string} id
     * @returns {Promise<import("./interface.js").Escrow | null>} null if there is no such escrow
     */
    async getEscrow(id) {
      throw notWired(); // TODO(demon)
    },
  };
}

function notWired() {
  return new EscrowError(
    "NOT_WIRED",
    "The Stellar escrow is not wired yet (src/escrow/stellar.js). Run without SALT_ESCROW to use the simulated one.",
  );
}
