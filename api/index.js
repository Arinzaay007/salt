// Vercel serverless entry. Runs SALT in local simulated escrow mode only:
// no Stellar keys, no testnet, no real XLM (the dashboard labels this).
// State lives in /tmp, so it resets when the function instance recycles.
//
// The policy is inlined (kept in sync with policy.json by a test) instead of
// imported/read from disk: a bare readFileSync path is not traced into the
// function bundle, and JSON import attributes (`with { type: "json" }`) are
// a SyntaxError on Node < 22, which crash-loops the function at parse time.
import { startSalt } from "../src/app.js";
import { parsePolicy } from "../src/policy.js";

delete process.env.SALT_ESCROW; // never stellar on the public deployment

export const POLICY = {
  maxPerCall: "0.10",
  maxPerDay: "0.25",
  approvedVendors: [
    {
      name: "Demo quote API",
      account: "demo-vendor",
      deliveryRule: {
        status: 200,
        equals: { symbol: "XLM-USD" },
        types: { price: "number", asOf: "string" },
      },
    },
  ],
};

let started = null;

export default async function handler(req, res) {
  try {
    started ??= startSalt({
      port: 0,
      dataDir: "/tmp/salt-data",
      policy: parsePolicy(POLICY),
    }).catch((error) => {
      started = null; // let the next request retry instead of caching failure
      throw error;
    });
    const { app } = await started;
    return app(req, res);
  } catch (error) {
    // Simulated demo only, no secrets in this process: surface the message
    // so a deployment failure is diagnosable instead of a bare 500.
    console.error(error);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ error: String(error?.message ?? error) }));
    }
  }
}
