// Ambiguous lock submission recovery: a create whose confirmation times
// out must be recovered by client-ref lookup, never reported as
// "nothing locked" and never blindly retried.
import test from "node:test";
import assert from "node:assert/strict";
import { createWithRecovery } from "../src/escrow/stellar.js";

const noSleep = async () => {};
function ambiguous(hash) {
  const e = new Error("timed out");
  e.ambiguous = true;
  e.hash = hash;
  return e;
}

test("normal create passes through untouched", async () => {
  const out = await createWithRecovery({
    submit: async () => ({ hash: "aa", value: { id: 1n } }),
    lookup: async () => { throw new Error("must not look up"); },
    sleep: noSleep,
  });
  assert.equal(out.hash, "aa");
});

test("ambiguous timeout recovers the landed escrow by ref", async () => {
  let lookups = 0;
  const out = await createWithRecovery({
    submit: async () => { throw ambiguous("deadbeef"); },
    lookup: async () => (++lookups < 3 ? null : { id: "7", status: "locked" }),
    attempts: 5,
    sleep: noSleep,
  });
  assert.equal(out.hash, "deadbeef");
  assert.equal(out.value.id, "7");
  assert.equal(lookups, 3);
});

test("non-ambiguous failure is not recovered or retried", async () => {
  let lookups = 0;
  await assert.rejects(
    createWithRecovery({
      submit: async () => { throw new Error("contract rejected"); },
      lookup: async () => { lookups++; return { id: "7" }; },
      sleep: noSleep,
    }),
    /contract rejected/,
  );
  assert.equal(lookups, 0);
});

test("unrecoverable ambiguity rethrows instead of claiming no lock", async () => {
  await assert.rejects(
    createWithRecovery({
      submit: async () => { throw ambiguous("cafe"); },
      lookup: async () => null,
      attempts: 3,
      sleep: noSleep,
    }),
    (e) => e.ambiguous === true && e.hash === "cafe",
  );
});
