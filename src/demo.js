// One-command demo: start the vendor API, run the agent scenarios, stop.
// Judges should never need two terminals to see SALT work.
import { spawn } from "node:child_process";

const server = spawn(process.execPath, ["src/server.js"], { stdio: "inherit" });
const stop = () => { if (!server.killed) server.kill(); };
process.on("SIGINT", () => { stop(); process.exit(130); });

async function waitForVendor() {
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch("http://localhost:8787/price");
      if (r.ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("vendor API did not start on http://localhost:8787");
}

try {
  await waitForVendor();
  const agent = spawn(process.execPath, ["src/agent.js"], { stdio: "inherit" });
  const code = await new Promise((resolve) => agent.on("close", resolve));
  stop();
  process.exit(code ?? 1);
} catch (err) {
  console.error(`demo failed: ${err.message}`);
  stop();
  process.exit(1);
}
