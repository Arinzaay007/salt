import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Reads a JSON file. Returns `fallback` if there is no file (or no path, for in-memory use). */
export function readJson(file, fallback) {
  if (!file || !existsSync(file)) return fallback;
  return JSON.parse(readFileSync(file, "utf8"));
}

/** Writes through a temporary file, so a crash can't leave half a file behind. */
export function writeJson(file, value) {
  if (!file) return;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}
