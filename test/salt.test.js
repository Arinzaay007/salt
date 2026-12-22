import test from "node:test";
import assert from "node:assert/strict";
import { startSalt } from "../src/app.js";
import { checkDelivery, hashRule, sha256 } from "../src/delivery-rule.js";
import { loadPolicy, countedToday, sumAmounts } from "../src/policy.js";
import { toStroops, formatXlm } from "../src/money.js";
import { nowSeconds } from "../src/time.js";
import { join } from "node:path";

const policy = loadPolicy(join(import.meta.dirname, "../policy.json"));
const rule = policy.approvedVendors[0].deliveryRule;

async function withSalt(options, run) {
  const salt = await startSalt({ deadlineSeconds: 1, ...options });
  try {
    await run(salt);
  } finally {
    await salt.close();
  }
}

test("money uses stroops and exact decimal strings", () => {
  assert.equal(toStroops("0.05"), 500000n);
  assert.equal(toStroops("2"), 20000000n);
  assert.equal(formatXlm(500000n), "0.05");
  assert.equal(formatXlm(1n), "0.0000001");
  for (const invalid of ["1.12345678", "1e2", 0.1, "-1", " 1"]) assert.throws(() => toStroops(invalid));
});

test("delivery rule hashes are independent of property order", () => {
  assert.equal(hashRule({ status: 200, equals: { symbol: "XLM-USD", side: "buy" } }), hashRule({ equals: { side: "buy", symbol: "XLM-USD" }, status: 200 }));
  assert.notEqual(hashRule({ status: 200, equals: { symbol: "XLM-USD" } }), hashRule({ status: 201, equals: { symbol: "XLM-USD" } }));
});

test("delivery check verifies status, raw-body hash, escrow id, fields and types", () => {
  const body = Buffer.from(JSON.stringify({ escrowId: "e-1", symbol: "XLM-USD", price: 0.42, asOf: "now" }));
  const good = { status: 200, body, claimedHash: sha256(body) };
  assert.equal(checkDelivery(rule, "e-1", good).problem, null);
  assert.match(checkDelivery(rule, "e-2", good).problem, /different escrow/);
  assert.match(checkDelivery(rule, "e-1", { ...good, claimedHash: "bad" }).problem, /does not match the hash/);
  assert.match(checkDelivery(rule, "e-1", { ...good, status: 502 }).problem, /HTTP 502/);
  const badField = Buffer.from(JSON.stringify({ escrowId: "e-1", symbol: "USD", price: 0.42, asOf: "now" }));
  assert.match(checkDelivery(rule, "e-1", { status: 200, body: badField, claimedHash: sha256(badField) }).problem, /symbol/);
});

test("demo success: paid API checks locked escrow and releases on valid response", async () => {
  await withSalt({}, async ({ url, agent, journal }) => {
    const offer = await (await fetch(`${url}/vendor/price`)).json();
    assert.equal(offer.price, "0.05");
    assert.equal((await fetch(`${url}/vendor/quote`)).status, 402);
    const result = await agent.buy({ mode: "ok" });
    assert.equal(result.outcome, "released");
    assert.equal(journal.all()[0].escrow.status, "released");
    assert.match(journal.all()[0].verdict.proofHash, /^[0-9a-f]{64}$/);
    assert.match(result.data.escrowId, /^local-/);
    assert.equal(journal.all()[0].escrow.lockTx, null);
  });
});

test("vendor requires an exact-price escrow and only accepts one call per escrow", async () => {
  await withSalt({}, async ({ url, escrowStore }) => {
    const wrongPrice = await escrowStore.createEscrow({
      buyer: "demo-agent",
      vendor: "demo-vendor",
      amount: "500001",
      ruleHash: hashRule(rule),
      deadline: nowSeconds() + 30,
    });
    const underfunded = await fetch(`${url}/vendor/quote`, { headers: { "x-salt-escrow": wrongPrice.id } });
    assert.equal(underfunded.status, 402);
    assert.match((await underfunded.json()).error, /exactly match the price/);

    const escrow = await escrowStore.createEscrow({
      buyer: "demo-agent",
      vendor: "demo-vendor",
      amount: toStroops("0.05").toString(),
      ruleHash: hashRule(rule),
      deadline: nowSeconds() + 30,
    });
    assert.equal((await fetch(`${url}/vendor/quote?mode=fail`, { headers: { "x-salt-escrow": escrow.id } })).status, 502);
    const duplicate = await fetch(`${url}/vendor/quote`, { headers: { "x-salt-escrow": escrow.id } });
    assert.equal(duplicate.status, 402);
    assert.match((await duplicate.json()).error, /already been used/);
  });
});

test("demo failure: an HTTP error fails the rule and refunds", async () => {
  await withSalt({}, async ({ agent, journal }) => {
    assert.equal((await agent.buy({ mode: "fail" })).outcome, "refunded");
    assert.equal(journal.all()[0].escrow.refundReason, "rule_failed");
    assert.match(journal.all()[0].verdict.detail, /HTTP 502/);
  });
});

test("demo silence: deadline causes an automatic refund", async () => {
  await withSalt({ deadlineSeconds: 1 }, async ({ agent, journal }) => {
    assert.equal((await agent.buy({ mode: "silent" })).outcome, "refunded");
    assert.equal(journal.all()[0].escrow.refundReason, "timeout");
  });
});

test("daily cap counts locked and released amounts, not refunds", () => {
  const now = Math.floor(Date.now() / 1000);
  const escrows = [
    { status: "locked", amount: "500000", createdAt: now },
    { status: "released", amount: "250000", createdAt: now },
    { status: "refunded", amount: "500000", createdAt: now },
    { status: "released", amount: "500000", createdAt: now - 86400 },
  ];
  const counted = countedToday(escrows);
  assert.deepEqual(counted.map(({ status }) => status), ["locked", "released"]);
  assert.equal(sumAmounts(counted), 750000n);
  assert.equal(toStroops("0.25"), 2500000n);
});

test("owner per-call and daily caps block before creating an escrow", async () => {
  for (const cappedPolicy of [
    { ...policy, maxPerCall: toStroops("0.01") },
    { ...policy, maxPerDay: toStroops("0.04") },
  ]) {
    await withSalt({ policy: cappedPolicy }, async ({ agent, journal }) => {
      assert.equal((await agent.buy({ mode: "ok" })).outcome, "blocked");
      assert.equal(journal.all().length, 0);
    });
  }
});

test("only the exact approved delivery rule is accepted", async () => {
  const otherRule = { ...rule, equals: { symbol: "EUR-USD" } };
  const offers = { ...policy, approvedVendors: [{ ...policy.approvedVendors[0], deliveryRule: otherRule }] };
  await withSalt({ policy: offers }, async ({ agent, journal }) => {
    const result = await agent.buy({ mode: "ok" });
    assert.equal(result.outcome, "blocked");
    assert.match(result.message, /different delivery rule/);
    assert.equal(journal.all().length, 0);
  });
});

test("dashboard shows escrows, status, amounts and spend against daily cap", async () => {
  await withSalt({}, async ({ url, agent }) => {
    await agent.buy({ mode: "ok" });
    await agent.buy({ mode: "fail" });
    const state = await (await fetch(`${url}/api/state`)).json();
    assert.equal(state.backend, "local");
    assert.equal(state.today.spent, "0.05");
    assert.equal(state.today.locked, "0.00");
    assert.equal(state.limits.perDay, "0.25");
    assert.equal(state.purchases.length, 2);
    assert.deepEqual(state.purchases.map(({ status }) => status), ["refunded", "released"]);
    assert.ok(state.purchases.every(({ amount }) => amount === "0.05"));
    const page = await (await fetch(url)).text();
    assert.match(page, /Agent escrow dashboard/);
    assert.match(page, /Spent today/);
  });
});

test("journal, escrows and daily cap survive process restart", async (t) => {
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const dir = await mkdtemp(join(tmpdir(), "salt-app-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let first = await startSalt({ dataDir: dir });
  const created = await first.agent.buy({ mode: "ok" });
  assert.equal(created.outcome, "released");
  await first.close();
  const second = await startSalt({ dataDir: dir });
  try {
    const state = await (await fetch(`${second.url}/api/state`)).json();
    assert.equal(state.purchases.length, 1);
    assert.equal(state.today.spent, "0.05");
    assert.equal(state.purchases[0].status, "released");
  } finally {
    await second.close();
  }
});
