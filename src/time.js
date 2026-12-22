// Times are Unix seconds, the same clock a Soroban contract sees.

export function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

/** 1797947777 -> "2026-12-22" */
export function utcDay(seconds) {
  return new Date(seconds * 1000).toISOString().slice(0, 10);
}
