// Vercel serverless entry. Runs SALT in local simulated escrow mode only:
// no Stellar keys, no testnet, no real XLM (the dashboard labels this).
// State lives in /tmp, so it resets when the function instance recycles.
import policyJson from "../policy.json" with { type: "json" };
import { startSalt } from "../src/app.js";
import { parsePolicy } from "../src/policy.js";

delete process.env.SALT_ESCROW; // never stellar on the public deployment

let started = null;

export default async function handler(req, res) {
  // Importing policy.json (instead of reading it from disk) makes Vercel's
  // file tracer bundle it into the function; a bare readFileSync path is not
  // traced and the deployed function crashed with ENOENT policy.json.
  started ??= startSalt({
    port: 0,
    dataDir: "/tmp/salt-data",
    policy: parsePolicy(policyJson),
  }).catch((error) => {
    started = null; // let the next request retry instead of caching failure
    throw error;
  });
  const { app } = await started;
  return app(req, res);
}
