// npm run demo: every way a purchase can end, printed step by step. Runs in
// memory on a free port, so it can be repeated and does not touch data/.
// Exits with code 1 if any of them ends in the wrong place.
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { startSalt } from "./app.js";
import { toStroops } from "./money.js";
import { loadPolicy } from "./policy.js";
const policy = loadPolicy(join(dirname(fileURLToPath(import.meta.url)), "../policy.json"));
const lowLimit = { ...policy, maxPerCall: toStroops("0.01") };
const scenarios = [
  { title: "The vendor delivers", mode: "ok", expected: "released" },
  { title: "The vendor fails", mode: "fail", expected: "refunded" },
  { title: "The vendor stays silent", mode: "silent", expected: "refunded" },
  { title: "The price is over the owner's limit per call", mode: "ok", expected: "blocked", policy: lowLimit },
  { title: "The price is over the owner's limit per day", mode: "ok", expected: "blocked", policy: { ...policy, maxPerDay: toStroops("0.04") } },
];
const print = (label, text) => console.log(`   ${label.padEnd(9)} ${text}`);
let surprises = 0;
for (const [index, { title, mode, expected, ...options }] of scenarios.entries()) {
  const salt = await startSalt({ policy, ...options });
  if (index === 0) {
    console.log("SALT demo");
    console.log(salt.backend === "local" ? "Simulated escrow. Nothing here is on Stellar." : `Escrow: ${salt.backend}`);
  }
  console.log(`\n${index + 1}. ${title}`);
  const { outcome, message } = await salt.agent.buy({ mode, onStep: print });
  print(outcome, message);
  if (outcome !== expected) {
    print("WRONG", `expected ${expected}`);
    surprises += 1;
  }
  await salt.close();
}
console.log(surprises ? `\n${surprises} of ${scenarios.length} ended in the wrong place.` : `\nAll ${scenarios.length} ended where they should.`);
process.exitCode = surprises ? 1 : 0;