import test from "node:test";
import assert from "node:assert/strict";
import { createLocalEscrow } from "../src/escrow/local.js";
import { EscrowError } from "../src/escrow/interface.js";
import { nowSeconds } from "../src/time.js";

const HASH = "a".repeat(64);
const newInput = (overrides = {}) => ({
  buyer: "agent",
  vendor: "vendor",
  amount: "500000",
  ruleHash: HASH,
  deadline: nowSeconds() + 60,
  ...overrides,
});

async function create() {
  const backend = createLocalEscrow();
  const escrow = await backend.createEscrow(newInput());
  return { backend, escrow };
}

test("createEscrow returns every interface field in locked state", async () => {
  const { backend, escrow } = await create();
  assert.deepEqual(escrow, {
    id: "local-1",
    buyer: "agent",
    vendor: "vendor",
    amount: "500000",
    ruleHash: HASH,
    deadline: escrow.deadline,
    status: "locked",
    createdAt: escrow.createdAt,
    settledAt: null,
    proofHash: null,
    refundReason: null,
    lockTx: null,
    settleTx: null,
  });
  assert.equal((await backend.getEscrow(escrow.id)).status, "locked");
  assert.equal(await backend.getEscrow("missing"), null);
});

test("release sets the response hash and cannot be repeated", async () => {
  const { backend, escrow } = await create();
  const released = await backend.release(escrow.id, "b".repeat(64));
  assert.equal(released.status, "released");
  assert.equal(released.proofHash, "b".repeat(64));
  assert.ok(released.settledAt);
  await assert.rejects(backend.release(escrow.id, "b".repeat(64)), (error) => error instanceof EscrowError && error.code === "NOT_LOCKED");
  await assert.rejects(backend.refund(escrow.id, "timeout"), (error) => error.code === "NOT_LOCKED");
});

test("refund records an allowed reason and cannot be repeated", async () => {
  const { backend, escrow } = await create();
  const refunded = await backend.refund(escrow.id, "timeout");
  assert.equal(refunded.status, "refunded");
  assert.equal(refunded.refundReason, "timeout");
  assert.equal(refunded.proofHash, null);
  await assert.rejects(backend.refund(escrow.id, "timeout"), (error) => error.code === "NOT_LOCKED");
});

test("an expired escrow cannot be released, but can still be refunded", async () => {
  const backend = createLocalEscrow();
  const escrow = await backend.createEscrow(newInput({ deadline: nowSeconds() + 1 }));
  await new Promise((resolve) => setTimeout(resolve, 1050));
  await assert.rejects(backend.release(escrow.id, "b".repeat(64)), (error) => error.code === "EXPIRED");
  assert.equal((await backend.refund(escrow.id, "timeout")).status, "refunded");
});

test("validates buyer, amount, hashes, deadline and refund reason", async () => {
  const backend = createLocalEscrow();
  for (const input of [
    newInput({ buyer: "" }),
    newInput({ amount: "0" }),
    newInput({ amount: "1.5" }),
    newInput({ amount: 500000 }),
    newInput({ ruleHash: "not-a-hash" }),
    newInput({ deadline: nowSeconds() }),
  ]) {
    await assert.rejects(backend.createEscrow(input), (error) => error.code === "BAD_INPUT");
  }
  const escrow = await backend.createEscrow(newInput());
  await assert.rejects(backend.release(escrow.id, "bad"), (error) => error.code === "BAD_INPUT");
  await assert.rejects(backend.refund(escrow.id, "unknown"), (error) => error.code === "BAD_INPUT");
  await assert.rejects(backend.release("missing", "a".repeat(64)), (error) => error.code === "NOT_FOUND");
});

test("escrows survive a restart when backed by a file", async (t) => {
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = await mkdtemp(join(tmpdir(), "salt-escrow-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "escrows.json");
  const first = createLocalEscrow({ file });
  const locked = await first.createEscrow(newInput());
  const second = createLocalEscrow({ file });
  assert.deepEqual(await second.getEscrow(locked.id), locked);
  assert.equal((await second.release(locked.id, "c".repeat(64))).status, "released");
  assert.equal((await createLocalEscrow({ file }).getEscrow(locked.id)).settleTx, null);
});
