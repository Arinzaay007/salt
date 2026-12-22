// Deploy the SALT escrow contract to Stellar TESTNET and record the
// contract ID in .env. Reads the buyer secret from .env (testnet only).
//
// Prereqs: build the contract first (see contracts/README.md), then
//   node scripts/testnet-setup.js   (once, creates funded testnet accounts)
//   node scripts/deploy-testnet.js
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  Address,
  Asset,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  hash,
  rpc,
} from "@stellar/stellar-sdk";
import { submitSoroban } from "../src/stellar-submit.js";

const WASM_PATH =
  process.argv[2] ||
  "contracts/salt-escrow/target/wasm32v1-none/release/salt_escrow.wasm";
const RPC_URL = process.env.SALT_STELLAR_RPC_URL || "https://soroban-testnet.stellar.org";

function readEnv() {
  const out = {};
  if (existsSync(".env")) {
    for (const line of readFileSync(".env", "utf8").split("\n")) {
      const match = /^([A-Z_]+)=(.*)$/.exec(line.trim());
      if (match) out[match[1]] = match[2];
    }
  }
  return out;
}

const env = { ...readEnv(), ...process.env };
if (!env.SALT_AGENT_SECRET) {
  throw new Error("SALT_AGENT_SECRET missing — run node scripts/testnet-setup.js first.");
}
const signer = Keypair.fromSecret(env.SALT_AGENT_SECRET);
const server = new rpc.Server(RPC_URL);

async function submit(operation) {
  const account = await server.getAccount(signer.publicKey());
  const tx = new TransactionBuilder(account, {
    fee: "100",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(operation)
    .setTimeout(120)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`simulation failed: ${sim.error}`);
  console.log(`  resource fee ${sim.minResourceFee} stroops`);
  const { hash, value } = await submitSoroban({
    server,
    signer,
    passphrase: Networks.TESTNET,
    tx,
    sim,
  });
  return { hash, value };
}

const wasm = readFileSync(WASM_PATH);
const wasmHash = hash(wasm);
console.log(`wasm ${WASM_PATH} (${wasm.length} bytes) sha256 ${wasmHash.toString("hex")}`);

const upload = await submit(Operation.uploadContractWasm({ wasm }));
console.log(`upload tx ${upload.hash}`);

const nativeToken = Asset.native().contractId(Networks.TESTNET);
const create = await submit(
  Operation.createCustomContract({
    address: new Address(signer.publicKey()),
    wasmHash,
    constructorArgs: [new Address(nativeToken).toScVal()],
  }),
);
const contractId = create.value;
console.log(`deploy tx ${create.hash}`);
console.log(`contract ${contractId}`);
console.log(`native XLM token contract ${nativeToken}`);

// Record the contract ID in .env without touching the secrets.
const lines = readFileSync(".env", "utf8")
  .split("\n")
  .map((line) =>
    line.startsWith("SALT_STELLAR_CONTRACT_ID=")
      ? `SALT_STELLAR_CONTRACT_ID=${contractId}`
      : line,
  );
writeFileSync(".env", lines.join("\n"), { mode: 0o600 });
console.log("wrote SALT_STELLAR_CONTRACT_ID to .env");
