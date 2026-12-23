// Load .env (git-ignored, testnet settings written by scripts/testnet-setup.js)
// into process.env without overriding anything already set in the shell.
import { fileURLToPath } from "node:url";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
let loaded = false;
export function loadEnv() {
  if (loaded) return;
  loaded = true;
  const path = join(dirname(fileURLToPath(import.meta.url)), "../.env");
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const match = /^([A-Z_]+)=(.*)$/.exec(line.trim());
    if (match && process.env[match[1]] === undefined) {
      process.env[match[1]] = match[2];
    }
  }
}