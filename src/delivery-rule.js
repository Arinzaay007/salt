// The delivery rule says what counts as "delivered". It is plain data, so both
// sides can hash it and the hash can be pinned to the escrow:
//
//   {
//     "status": 200,                                    HTTP status
//     "equals": { "symbol": "XLM-USD" },                fields with an exact value
//     "types":  { "price": "number", "asOf": "string" } fields with a type
//   }
//
// The rule checks that the answer has the promised shape. It cannot tell
// whether the price in it is true.
import { createHash } from "node:crypto";

const FIELD_TYPES = ["string", "number", "boolean"];

export function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

/** Same rule, same hash, whatever order its keys were written in. */
export function hashRule(rule) {
  const sortKeys = (key, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : value;
  return sha256(JSON.stringify(rule, sortKeys));
}

/** Throws if a rule is misspelt or so loose that any answer would pass. */
export function assertRule(rule) {
  const { status, equals = {}, types = {}, ...unknown } = rule ?? {};
  if (Object.keys(unknown).length) throw new Error(`unknown delivery rule key "${Object.keys(unknown)[0]}"`);
  if (!Number.isInteger(status)) throw new Error("a delivery rule needs an HTTP status");
  if (Object.keys(equals).length + Object.keys(types).length === 0) {
    throw new Error("a delivery rule must check at least one field");
  }
  for (const [field, type] of Object.entries(types)) {
    if (!FIELD_TYPES.includes(type)) throw new Error(`"${field}" has unknown type "${type}"`);
  }
}

/**
 * Checks one vendor response.
 *
 * @param {object} rule
 * @param {string} escrowId  The escrow this response has to belong to.
 * @param {{ status: number, body: Buffer, claimedHash: string | null }} response
 *   `body` is the raw bytes. `claimedHash` is the vendor's x-salt-response-hash header.
 * @returns {{ problem: string | null, proofHash: string }}
 *   `proofHash` is the SHA-256 of the raw bytes, so anyone holding the response can recompute it.
 */
export function checkDelivery(rule, escrowId, response) {
  const proofHash = sha256(response.body);
  return { problem: findProblem(rule, escrowId, response, proofHash), proofHash };
}

function findProblem(rule, escrowId, { status, body, claimedHash }, proofHash) {
  if (status !== rule.status) return `The vendor answered HTTP ${status}. The rule needs ${rule.status}.`;
  if (claimedHash !== proofHash) return "The response does not match the hash the vendor sent with it.";

  let data;
  try {
    data = JSON.parse(body.toString("utf8"));
  } catch {
    return "The response is not valid JSON.";
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return "The response is not a JSON object.";
  if (data.escrowId !== escrowId) return "The response belongs to a different escrow.";

  for (const [field, value] of Object.entries(rule.equals ?? {})) {
    if (data[field] !== value) return `"${field}" must be ${JSON.stringify(value)}.`;
  }
  for (const [field, type] of Object.entries(rule.types ?? {})) {
    if (typeof data[field] !== type) return `"${field}" must be a ${type}.`;
  }
  return null;
}
