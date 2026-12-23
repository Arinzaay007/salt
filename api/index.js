// Vercel serverless entry. Runs SALT in local simulated escrow mode only:
// no Stellar keys, no testnet, no real XLM (the dashboard labels this).
// State lives in /tmp, so it resets when the function instance recycles.
import { startSalt } from "../src/app.js";

delete process.env.SALT_ESCROW; // never stellar on the public deployment

let started = null;

export default async function handler(req, res) {
  started ??= startSalt({ port: 0, dataDir: "/tmp/salt-data" });
  const { app } = await started;
  return app(req, res);
}
