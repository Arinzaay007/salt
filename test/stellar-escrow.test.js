// This is the real testnet acceptance test for demon's adapter.
// It refuses to run against the local simulation, so a local green test cannot
// be mistaken for on-chain evidence. It needs a funded testnet buyer account.
import test from "node:test";
import assert from "node:assert/strict";
import { openEscrow } from "../src/escrow/index.js";
import { nowSeconds } from "../src/time.js";

const HASH = "a".repeat(64);
let backend;
let setupError;

try {
  if (process.env.SALT_ESCROW !== "stellar") throw new Error('Set SALT_ESCROW="stellar" to run the real testnet acceptance test.');
  backend = await openEscrow();
  if (backend.backend !== "stellar") throw new Error("Refusing to run: the selected escrow is not Stellar.");
} catch (error) {
  setupError = error;
}

test("create, read, release and refund on Stellar testnet", async (t) => {
  if (process.env.SALT_ESCROW !== "stellar") {
    t.skip('Run `npm run test:escrow` to require the real Stellar testnet adapter.');
    return;
  }
  if (setupError) {
    assert.fail(setupError.message);
  }

  // Read-only preflight: intentionally happens before requiring a private key.
  assert.equal(await backend.getEscrow("__salt_interface_preflight__"), null);

  const buyer = process.env.SALT_AGENT_ACCOUNT;
  const vendor = process.env.SALT_VENDOR_ACCOUNT;
  assert.ok(buyer, "set SALT_AGENT_ACCOUNT to the buyer's public testnet address");
  assert.ok(vendor, "set SALT_VENDOR_ACCOUNT to the vendor's public testnet address");

  const base = {
    buyer,
    vendor,
    amount: process.env.SALT_TEST_AMOUNT_STROOPS || "10000",
    ruleHash: HASH,
    deadline: nowSeconds() + 3600,
  };

  const releasedLock = await backend.createEscrow(base);
  assert.equal(releasedLock.status, "locked");
  assert.match(releasedLock.lockTx, /^[0-9a-f]{64}$/i, "lockTx must be the real transaction hash");
  assert.equal((await backend.getEscrow(releasedLock.id)).status, "locked");
  const released = await backend.release(releasedLock.id, "b".repeat(64));
  assert.equal(released.status, "released");
  assert.match(released.settleTx, /^[0-9a-f]{64}$/i, "settleTx must be the real transaction hash");
  assert.equal(released.proofHash, "b".repeat(64));
  assert.equal((await backend.getEscrow(releasedLock.id)).status, "released");

  const refundLock = await backend.createEscrow(base);
  assert.equal(refundLock.status, "locked");
  assert.match(refundLock.lockTx, /^[0-9a-f]{64}$/i, "lockTx must be the real transaction hash");
  const refunded = await backend.refund(refundLock.id, "rule_failed");
  assert.equal(refunded.status, "refunded");
  assert.equal(refunded.refundReason, "rule_failed");
  assert.match(refunded.settleTx, /^[0-9a-f]{64}$/i, "settleTx must be the real transaction hash");
  assert.equal((await backend.getEscrow(refundLock.id)).status, "refunded");

  await assert.rejects(backend.release(releasedLock.id, "c".repeat(64)), (error) => error.code === "NOT_LOCKED");
  await assert.rejects(backend.refund(refundLock.id, "timeout"), (error) => error.code === "NOT_LOCKED");

  // Safe evidence only: public transaction hashes, never account secrets.
  console.log(JSON.stringify({
    network: "Stellar testnet",
    releaseEscrow: releasedLock.id,
    releaseLockTx: releasedLock.lockTx,
    releaseSettleTx: released.settleTx,
    refundEscrow: refundLock.id,
    refundLockTx: refundLock.lockTx,
    refundSettleTx: refunded.settleTx,
  }, null, 2));
});
