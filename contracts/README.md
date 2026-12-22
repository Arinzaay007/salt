# Soroban escrow hand-off — `demon`

**Status: not implemented.** This folder has no contract source or deployed contract. The app is currently wired to `src/escrow/local.js`, a local simulation. No XLM or Stellar transaction is involved.

The assignment is to implement the contract and adapter below on **Stellar testnet only**. Do not add secrets or private keys to Git. Do not use mainnet. Do not invent transaction hashes, contract IDs or proof of deployment.

## Required adapter interface

Implement `src/escrow/stellar.js` behind the existing interface in [`../src/escrow/interface.js`](../src/escrow/interface.js). The agent, vendor and dashboard must remain independent of the specific contract ABI.

```js
createEscrow({ buyer, vendor, amount, ruleHash, deadline })
  -> Promise<Escrow>

release(id, proofHash)
  -> Promise<Escrow>

refund(id, reason)
  -> Promise<Escrow>

getEscrow(id)
  -> Promise<Escrow | null>
```

`Escrow` fields and errors are documented in `src/escrow/interface.js`. At a glance:

- `amount` is an integer number of **stroops encoded as a decimal string** (`"500000"` = 0.05 XLM). In contract code use the asset's smallest unit; do not convert through a float.
- `ruleHash` and `proofHash` are lower-case SHA-256 hex strings (64 characters). Convert them to/from `BytesN<32>` at the boundary.
- `deadline`, `createdAt` and `settledAt` are Unix seconds, as used by `env.ledger().timestamp()`.
- An escrow can settle only once: `locked` → `released` or `refunded`.
- Only the buyer can call `release`, and only before the deadline. The buyer may `refund` at any time; anyone may call `refund` after expiry so funds cannot be stranded. A vendor cannot release funds to itself.
- `release` transfers the locked asset to the recorded vendor. `refund` returns it to the recorded buyer.
- `createEscrow` must reject expired deadlines, zero amounts, malformed hashes and invalid accounts. The contract must authenticate the buyer and vendor appropriately.
- Each returned transaction hash is the real successful Stellar transaction hash. Reads may return null hashes; never fill those fields with placeholder text.
- `getEscrow` is a read-only call and must not require a secret key. `NOT_FOUND`, `NOT_LOCKED`, `EXPIRED`, `BAD_INPUT` and `NOT_WIRED` are the interface error codes; see that file for their meanings.

## App configuration

`SALT_ESCROW=stellar` selects the adapter, but it intentionally fails closed until wired. Add an `.env.example` with **names only**, once the exact adapter settings are settled. Expected settings will include a testnet contract ID, testnet RPC URL, testnet network passphrase and the buyer's secret key. Keep the secret in a local ignored `.env`, never commit it, print it or include it in errors. Fund only a testnet account.

When using `@stellar/stellar-sdk`'s `contract.Client`, a contract call simulates first; only `signAndSend()` submits a transaction. Wait for a successful transaction result before returning. The submitted hash is at `sent.sendTransactionResponse.hash`; it is not a preview or a locally generated identifier. A read-only `getEscrow` must use the RPC read/query path.

## Acceptance check

After implementation, make this command pass against **testnet** using explicit test credentials and a funded testnet buyer:

```sh
SALT_ESCROW=stellar npm run test:escrow
```

The interface test must create, read, release and refund real testnet escrows, check both settlement paths and single-settlement behavior, and print/capture the real transaction hashes for the team. Check no secrets or private keys appear in output or Git. The command does not pass today; the adapter is unimplemented.

Before making any on-chain claim, record the actual testnet network, contract ID and verifiable transaction hashes in the submission docs. Testnet reset notices can invalidate old evidence; redeploy and rerun if necessary.
