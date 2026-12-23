import { loadEnv } from "../env.js";
import { createLocalEscrow } from "./local.js";

/** Opens the escrow backend named by SALT_ESCROW: "local" (the default, simulated) or "stellar". */
export async function openEscrow({ file = null } = {}) {
  const backend = process.env.SALT_ESCROW || "local";
  // .env holds testnet settings; only load it for the stellar backend so
  // local demo/tests stay deterministic on machines that have one.
  if (backend === "stellar") loadEnv();
  if (backend === "local") return createLocalEscrow({ file });
  if (backend === "stellar") {
    // Lazy: the Stellar SDK is heavy and must not load in local/simulated
    // mode (e.g. the public Vercel deployment), where it is never used.
    const { createStellarEscrow } = await import("./stellar.js");
    return createStellarEscrow();
  }
  throw new Error(`SALT_ESCROW must be "local" or "stellar", not "${backend}".`);
}
