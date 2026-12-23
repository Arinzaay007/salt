import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import express from "express";
import { createAgent } from "./agent.js";
import { createDashboard } from "./dashboard.js";
import { loadEnv } from "./env.js";
import { openEscrow } from "./escrow/index.js";
import { createJournal } from "./journal.js";
import { loadPolicy } from "./policy.js";
import { createVendor } from "./vendor.js";
/**
 * Starts the vendor API (/vendor), the agent and the dashboard (/) in one process.
 *
 * With no options everything stays in memory on a free port. That is what the
 * demo and the tests use.
 */
export async function startSalt({
  port = 0,
  dataDir = null,
  escrow = null,
  policy = loadPolicy(join(dirname(fileURLToPath(import.meta.url)), "../policy.json")),
  agentAccount = null,
  vendorAccount = null,
  // On-chain settlement takes a few ledgers, so stellar mode needs a
  // longer vendor deadline than the in-memory demo.
  deadlineSeconds = Number(
    process.env.SALT_DEADLINE_SECONDS || (process.env.SALT_ESCROW === "stellar" ? 180 : 5),
  ),
} = {}) {
  if (process.env.SALT_ESCROW === "stellar") loadEnv();
  agentAccount ??= process.env.SALT_AGENT_ACCOUNT || "demo-agent";
  vendorAccount ??= process.env.SALT_VENDOR_ACCOUNT || "demo-vendor";
  if (!Number.isInteger(deadlineSeconds) || deadlineSeconds < 1) {
    throw new Error("SALT_DEADLINE_SECONDS must be a whole number of seconds, 1 or more.");
  }
  // policy.json names the demo vendor account; when real (testnet) accounts
  // are configured, the approved vendor is that account instead.
  if (vendorAccount !== "demo-vendor") {
    policy = {
      ...policy,
      approvedVendors: policy.approvedVendors.map((vendor) =>
        vendor.account === "demo-vendor" ? { ...vendor, account: vendorAccount } : vendor,
      ),
    };
  }
  escrow ??= await openEscrow({ file: dataDir && join(dataDir, "local-escrows.json") });
  await escrow.getEscrow("0"); // Fails here, before anything starts, if the backend can't be read.
  const journal = createJournal(dataDir && join(dataDir, "journal.json"));
  const app = express();
  app.disable("x-powered-by");
  app.use("/vendor", createVendor({ account: vendorAccount, escrow }));
  const server = await listen(app, port);
  const url = `http://127.0.0.1:${server.address().port}`;
  const agent = createAgent({
    account: agentAccount,
    vendorUrl: `${url}/vendor`,
    escrow,
    policy,
    journal,
    deadlineSeconds,
  });
  app.use(createDashboard({ agent, journal, policy, backend: escrow.backend }));
  app.use(sendError);
  const settleTimer = setInterval(() => {
    agent.settleLeftovers().catch((error) => console.error("Could not check open escrows:", error.message));
  }, 1000);
  async function close() {
    clearInterval(settleTimer);
    const closed = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections(); // "silent" calls would keep the server open
    await closed;
  }
  return { app, url, backend: escrow.backend, escrowStore: escrow, agent, journal, close };
}
function listen(app, port) {
  return new Promise((resolve, reject) => {
    const server = app.listen(port, "0.0.0.0");
    server.once("error", reject);
    server.once("listening", () => {
      server.off("error", reject);
      resolve(server);
    });
  });
}
// Express knows an error handler by its four parameters.
function sendError(error, req, res, next) {
  if (res.headersSent) return next(error);
  const status = error.status ?? 500;
  if (status >= 500) console.error(error);
  res.status(status).json({ error: status >= 500 ? "Internal error" : error.message });
}