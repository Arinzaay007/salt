// The Vercel entry inlines the policy (bundling/Node-version reasons, see
// api/index.js); it must never drift from policy.json.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { POLICY } from "../api/index.js";

test("inlined Vercel policy matches policy.json", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  assert.deepEqual(POLICY, JSON.parse(readFileSync(join(root, "policy.json"), "utf8")));
});
