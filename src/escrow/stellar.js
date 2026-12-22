// Stellar testnet escrow adapter.
//
// Talks to the SALT Soroban escrow contract (contracts/salt-escrow) on
// Stellar TESTNET only. The buyer key comes from the environment
// (SALT_AGENT_SECRET); it is never logged or written to the repo.
// getEscrow is a read-only simulation and needs no secret key — only a
// public account to simulate from (SALT_AGENT_ACCOUNT or
// SALT_VENDOR_ACCOUNT), because RPC simulation requires a source account.
//
// Configuration (see .env.example):
//   SALT_STELLAR_CONTRACT_ID        deployed escrow contract (C...)
//   SALT_STELLAR_RPC_URL            default https://soroban-testnet.stellar.org
//   SALT_STELLAR_NETWORK_PASSPHRASE default testnet; mainnet is refused
//   SALT_AGENT_SECRET               buyer secret key (S...), testnet only
//   SALT_AGENT_ACCOUNT              buyer public address (G...)
//   SALT_VENDOR_ACCOUNT             vendor public address (G...)
import {
  Address,
  Contract,
  Keypair,
  Networks,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";
import {
  EscrowError,
  assertHash,
  assertNewEscrow,
  assertRefundReason,
} from "./interface.js";
import { nowSeconds } from "../time.js";
import { submitSoroban } from "../stellar-submit.js";

const REASON_TO_CODE = { rule_failed: 0, timeout: 1, unreachable: 2 };
const CODE_TO_REASON = ["rule_failed", "timeout", "unreachable"];
// Contract error codes (contracts/salt-escrow/src/lib.rs).
const CONTRACT_ERRORS = { 1: "NOT_FOUND", 2: "NOT_LOCKED", 3: "EXPIRED", 4: "BAD_INPUT" };

export async function createStellarEscrow(env = process.env) {
  const contractId = env.SALT_STELLAR_CONTRACT_ID;
  if (!contractId || !StrKey.isValidContract(contractId)) {
    throw new EscrowError(
      "NOT_WIRED",
      "Set SALT_STELLAR_CONTRACT_ID to the deployed testnet escrow contract (see contracts/README.md).",
    );
  }
  const passphrase = env.SALT_STELLAR_NETWORK_PASSPHRASE || Networks.TESTNET;
  if (passphrase !== Networks.TESTNET) {
    throw new EscrowError("BAD_INPUT", "SALT escrow is testnet-only; refusing a non-testnet network passphrase.");
  }
  const rpcUrl = env.SALT_STELLAR_RPC_URL || "https://soroban-testnet.stellar.org";
  const server = new rpc.Server(rpcUrl);
  const contract = new Contract(contractId);

  const secret = env.SALT_AGENT_SECRET || env.SALT_BUYER_SECRET || null;
  const signer = secret ? Keypair.fromSecret(secret) : null;
  const buyerAccount = signer?.publicKey() || env.SALT_AGENT_ACCOUNT || null;
  const readSource = buyerAccount || env.SALT_VENDOR_ACCOUNT || null;

  async function simulate(source, method, args) {
    const account = await server.getAccount(source);
    const tx = new TransactionBuilder(account, { fee: "100", networkPassphrase: passphrase })
      .addOperation(contract.call(method, ...args))
      .setTimeout(120)
      .build();
    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) throw mapContractError(sim.error);
    return { tx, sim };
  }

  async function read(method, args) {
    if (!readSource) {
      throw new EscrowError(
        "NOT_WIRED",
        "Set SALT_AGENT_ACCOUNT or SALT_VENDOR_ACCOUNT (public address) so reads can simulate.",
      );
    }
    const { sim } = await simulate(readSource, method, args);
    return scValToNative(sim.result.retval);
  }

  async function invoke(method, args) {
    if (!signer) {
      throw new EscrowError("NOT_WIRED", "Set SALT_AGENT_SECRET to the buyer's testnet secret key to move funds.");
    }
    const { tx, sim } = await simulate(signer.publicKey(), method, args);
    // Resolves only once the transaction has succeeded on-chain. Handles
    // testnet rent pushing the resource fee past the uint32 fee limit via
    // a fee-bump transaction (see src/stellar-submit.js).
    try {
      return await submitSoroban({ server, signer, passphrase, tx, sim });
    } catch (error) {
      throw mapContractError(error.message);
    }
  }

  async function getEscrow(id) {
    // On-chain ids are numeric; anything else cannot exist. This also lets
    // callers probe the backend without any account configured.
    if (!/^\d+$/.test(String(id))) return null;
    const record = await read("get", [nativeToScVal(BigInt(id), { type: "u64" })]);
    return record ? toEscrow(record) : null;
  }

  async function settle(id, method, args, check) {
    const existing = await getEscrow(id);
    if (!existing) throw new EscrowError("NOT_FOUND", `There is no escrow ${id}.`);
    if (existing.status !== "locked") {
      throw new EscrowError("NOT_LOCKED", `Escrow ${id} is already ${existing.status}.`);
    }
    if (check) check(existing);
    const { hash, value } = await invoke(method, args);
    const escrow = value ? toEscrow(value) : { ...existing };
    escrow.settleTx = hash;
    escrow.lockTx = existing.lockTx;
    return escrow;
  }

  return {
    backend: "stellar",
    contractId,

    async createEscrow({ buyer, vendor, amount, ruleHash, deadline }) {
      assertNewEscrow({ buyer, vendor, amount, ruleHash, deadline }, nowSeconds());
      if (!StrKey.isValidEd25519PublicKey(buyer) || !StrKey.isValidEd25519PublicKey(vendor)) {
        throw new EscrowError("BAD_INPUT", "buyer and vendor must be Stellar public addresses (G...).");
      }
      if (signer && buyer !== signer.publicKey()) {
        throw new EscrowError("BAD_INPUT", "buyer must be the account whose secret is in SALT_AGENT_SECRET.");
      }
      const { hash, value } = await invoke("create", [
        new Address(buyer).toScVal(),
        new Address(vendor).toScVal(),
        nativeToScVal(BigInt(amount), { type: "i128" }),
        nativeToScVal(Buffer.from(ruleHash, "hex"), { type: "bytes" }),
        nativeToScVal(BigInt(deadline), { type: "u64" }),
      ]);
      const escrow = toEscrow(value);
      escrow.lockTx = hash;
      return escrow;
    },

    async release(id, proofHash) {
      assertHash("proofHash", proofHash);
      return settle(
        id,
        "release",
        [
          nativeToScVal(BigInt(id), { type: "u64" }),
          nativeToScVal(Buffer.from(proofHash, "hex"), { type: "bytes" }),
        ],
        (existing) => {
          if (nowSeconds() >= existing.deadline) {
            throw new EscrowError("EXPIRED", `Escrow ${id} passed its deadline; refund it instead.`);
          }
        },
      );
    },

    async refund(id, reason) {
      assertRefundReason(reason);
      return settle(id, "refund", [
        nativeToScVal(BigInt(id), { type: "u64" }),
        nativeToScVal(REASON_TO_CODE[reason], { type: "u32" }),
      ]);
    },

    getEscrow,
  };
}

/** Convert the contract's Escrow struct (native JS form) to the app shape. */
function toEscrow(record) {
  return {
    id: String(record.id),
    buyer: addressToString(record.buyer),
    vendor: addressToString(record.vendor),
    amount: String(record.amount),
    ruleHash: bytesToHex(record.rule_hash),
    deadline: Number(record.deadline),
    status: statusToString(record.status),
    createdAt: Number(record.created_at),
    settledAt: record.settled_at == null ? null : Number(record.settled_at),
    proofHash: record.proof_hash == null ? null : bytesToHex(record.proof_hash),
    refundReason: record.refund_reason == null ? null : CODE_TO_REASON[Number(record.refund_reason)],
    // A contract cannot know its own transaction hashes; create/release/
    // refund fill these in from the submitted transaction. Reads leave
    // them null rather than inventing values.
    lockTx: null,
    settleTx: null,
  };
}

function addressToString(value) {
  if (typeof value === "string") return value;
  if (value && typeof value.toString === "function") return value.toString();
  return String(value);
}

function bytesToHex(value) {
  return Buffer.from(value).toString("hex");
}

function statusToString(value) {
  // Soroban unit-variant enums arrive as ["Locked"] (or { tag: "Locked" }
  // in some SDK paths); accept both.
  const tag = Array.isArray(value) ? value[0] : value?.tag ?? value;
  return String(tag).toLowerCase();
}

function mapContractError(message) {
  const match = /Error\(Contract, #(\d+)\)/.exec(String(message));
  if (match && CONTRACT_ERRORS[match[1]]) {
    return new EscrowError(CONTRACT_ERRORS[match[1]], `Escrow contract rejected the call (${CONTRACT_ERRORS[match[1]]}).`);
  }
  return new EscrowError("BAD_INPUT", `Stellar escrow call failed: ${String(message).slice(0, 300)}`);
}
