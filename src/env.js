// Load .env (git-ignored, testnet settings written by scripts/testnet-setup.js)
// into process.env without overriding anything already set in the shell.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

let loaded = false;

export function loadEnv() {
  if (loaded) return;
  loaded = true;
  const path = join(import.meta.dirname, "../.env");
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const match = /^([A-Z_]+)=(.*)$/.exec(line.trim());
    if (match && process.env[match[1]] === undefined) {
      process.env[match[1]] = match[2];
    }
  }
}
