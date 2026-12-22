// Amounts are whole stroops (1 XLM = 10,000,000 stroops), never floats.
// The code calculates with BigInt. In JSON and in the escrow interface an
// amount is a string of digits, because JSON has no BigInt.

const DECIMALS = 7;

/** "0.05" -> 500000n. Throws on anything that is not a plain decimal string. */
export function toStroops(xlm) {
  const match = typeof xlm === "string" && /^(\d{1,12})(?:\.(\d{1,7}))?$/.exec(xlm);
  if (!match) throw new Error(`${JSON.stringify(xlm)} is not an XLM amount`);
  const [, whole, fraction = ""] = match;
  return BigInt(whole + fraction.padEnd(DECIMALS, "0"));
}

/** 500000n -> "0.05". Always shows at least two decimals. */
export function formatXlm(stroops) {
  const digits = BigInt(stroops).toString().padStart(DECIMALS + 1, "0");
  const whole = digits.slice(0, -DECIMALS);
  const fraction = digits.slice(-DECIMALS).replace(/0+$/, "").padEnd(2, "0");
  return `${whole}.${fraction}`;
}
