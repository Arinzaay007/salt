# Soroban escrow — SALT on Stellar testnet

**Status: implemented and deployed on Stellar testnet (22 Dec 2026).**
The contract source is in [`salt-escrow/src/lib.rs`](salt-escrow/src/lib.rs)
(Rust, soroban-sdk 30.1) and the app adapter is
[`../src/escrow/stellar.js`](../src/escrow/stellar.js). Testnet only —
the adapter refuses any non-testnet network passphrase, and no secret key
is in this repo (keys live in a git-ignored `.env`).

## Deployed evidence (testnet)

- **Contract:** `CBT6YILLY5RVRBSFQWWPDPLRZXPC6EWBLDD2YW26RGCSPTGTNFE2NYM6`
  ([explorer](https://stellar.expert/explorer/testnet/contract/CBT6YILLY5RVRBSFQWWPDPLRZXPC6EWBLDD2YW26RGCSPTGTNFE2NYM6))
- **Wasm hash:** `37aab18d4efe2a72281000d3148c3b2bec6557790094fe35fdab35525377df79`
- **Asset:** native XLM Stellar Asset Contract
  `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`
- **Demo buyer:** `GC5TCXM7XXD4JDJENLMA6NJZRUBDS6SLG7NX4PV2T5DMEFDEYIMQH6DO`
- **Demo vendor:** `GC566ZIAYLHPWMTXSFHDVSYMDTGYRRNJYXMR3VNRD5HVMJLZACML2W2P`

| Step | Transaction |
| --- | --- |
| Upload wasm | [`f45a07cf…3175f`](https://stellar.expert/explorer/testnet/tx/f45a07cf46f328ade4a1d94c7f925be0a3ebe76bccbadf0243b457357c93175f) |
| Deploy contract | [`ebd762bb…05038a3`](https://stellar.expert/explorer/testnet/tx/ebd762bb2c9f8ea63780d295e6bec13d7f3db3f56092e8de05a0b54fa05038a3) |
| Acceptance escrow 1: lock 0.001 XLM | [`da7eed16…73da2`](https://stellar.expert/explorer/testnet/tx/da7eed16991d7be9db32c8b27ad609c398deda58d25cfeccc79a50e53b973da2) |
| Acceptance escrow 1: release to vendor | [`c6c14629…48659`](https://stellar.expert/explorer/testnet/tx/c6c1462980c7eac78a902a06439fea4e1a87710cca359a415ce5d2c0ffb48659) |
| Acceptance escrow 2: lock 0.001 XLM | [`56c9abbf…db35c9`](https://stellar.expert/explorer/testnet/tx/56c9abbfcbd541f2cdb156efa8bafab8ace22d582dc6540b2eba68dcccdb35c9) |
| Acceptance escrow 2: refund to buyer | [`96df2f32…bda90e`](https://stellar.expert/explorer/testnet/tx/96df2f32223808cc4638359af9d34c5cadbcad879010cbcd2b9c4cb7f2bda90e) |
| App escrow 3: lock 0.05 XLM (dashboard flow) | [`4ab3c072…447c`](https://stellar.expert/explorer/testnet/tx/4ab3c0721a1435d3297eaf038ed82c6236efb6f4e57f6f74ae550a44b376447c) |
| App escrow 3: release on delivered quote | [`5fcc5de4…fc3a35`](https://stellar.expert/explorer/testnet/tx/5fcc5de4d05fc6ce7a3a804da4a3e7800702ae126e6cf5c99269dafc80fc3a35) |
| App escrow 4: lock 0.05 XLM | [`86c76f33…b235e`](https://stellar.expert/explorer/testnet/tx/86c76f33bd2fb90ac601adde668a5f1dff2544ac013ae8ac396b892ccd3b235e) |
| App escrow 4: refund on vendor failure | [`c703d67e…14e8e2c5afcf83be014`](https://stellar.expert/explorer/testnet/tx/c703d67ed7a550fea69c9d39e447e2c7b759304fd40b8e89ae2c5afcf83be014) |

Testnet resets wipe accounts and contracts; if these links stop resolving,
redeploy with the steps below and update this table.

## Contract behavior

```rust
create(buyer, vendor, amount /* stroops */, rule_hash /* BytesN<32> */, deadline /* unix secs */) -> Escrow
release(id, proof_hash) -> Escrow   // buyer only, while locked, before deadline
refund(id, reason) -> Escrow        // buyer anytime; anyone after deadline
get(id) -> Option<Escrow>           // read-only, no auth
```

- `create` authenticates the buyer and transfers the amount from buyer to
  the contract (native XLM SAC). Zero amounts, past deadlines and
  buyer == vendor are rejected.
- An escrow settles exactly once: `locked → released | refunded`.
  Double-settlement returns `NotLocked` (adapter code `NOT_LOCKED`).
- `release` pays the recorded vendor and stores the proof hash (SHA-256 of
  the vendor's raw response). A vendor cannot release to itself — only the
  buyer can call it, after checking delivery off-chain.
- `refund` returns the amount to the buyer and stores the reason
  (0 rule_failed, 1 timeout, 2 unreachable). After the deadline anyone may
  refund, so funds cannot be stranded.
- The delivery-rule check itself happens in the agent (see
  `src/delivery-rule.js`); the contract enforces custody, single
  settlement, deadlines and who may settle. This is delivery-rule and
  response-hash checking, **not** TLSNotary or an oracle.

## Adapter

`src/escrow/stellar.js` implements the four-method interface in
`src/escrow/interface.js` with `@stellar/stellar-sdk`. Reads are RPC
simulations and need no secret (only a public account to simulate from).
Writes simulate, sign with `SALT_AGENT_SECRET`, submit, and resolve only
after the transaction succeeds on-chain; the returned `lockTx`/`settleTx`
are the real submitted hashes. A contract cannot know its own transaction
hashes, so `getEscrow` reads return null hash fields — the app keeps the
hashes from the create/settle calls in its journal.

One testnet quirk: rent for creating contract-code/persistent entries can
push the resource fee past the transaction fee field's uint32 limit
(~429 XLM; the wasm upload above declared ~1,724 testnet XLM of resource
fee). `src/stellar-submit.js` handles that with a fee-bump transaction per
CAP-0066. Friendbot testnet XLM has no value; this path is testnet-only.

## Reproduce

Requirements: Node 22.12+, Rust with the `wasm32v1-none` target, and the
Stellar CLI (for building the wasm).

```sh
npm ci
npm run testnet:setup        # fresh friendbot-funded testnet buyer/vendor -> .env
cd contracts/salt-escrow && stellar contract build && cd ../..
npm run deploy:testnet       # uploads wasm, deploys, writes contract ID to .env
set -a; . ./.env; set +a
SALT_ESCROW=stellar npm run test:escrow   # create/read/release/refund on testnet
SALT_ESCROW=stellar npm start             # dashboard + vendor + agent on testnet
```

Contract unit tests: `cd contracts/salt-escrow && cargo test`.
Configuration names are documented in [`.env.example`](../.env.example);
`.env` itself is git-ignored and must never be committed.
