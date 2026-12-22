# Soroban escrow — SALT on Stellar testnet

**Status: implemented and deployed on Stellar testnet (22 Dec 2026).**
The contract source is in [`salt-escrow/src/lib.rs`](salt-escrow/src/lib.rs)
(Rust, soroban-sdk 30.1) and the app adapter is
[`../src/escrow/stellar.js`](../src/escrow/stellar.js). Testnet only —
the adapter refuses any non-testnet network passphrase, and no secret key
is in this repo (keys live in a git-ignored `.env`).

## Deployed evidence (testnet)

Current hardened deployment (22 Dec 2026, after Arena review: 7-day
deadline bound inside storage TTL + idempotent client-ref creation):

- **Contract:** `CB767SYEQDP33JUJGACPTDE6GRDVTFYSJZHDUKHUC35VN6VFUYKBD2HB`
  ([explorer](https://stellar.expert/explorer/testnet/contract/CB767SYEQDP33JUJGACPTDE6GRDVTFYSJZHDUKHUC35VN6VFUYKBD2HB))
- **Wasm hash:** `72dba8e03933cc97cf2371413d2d81d523fe0badb8897c2818fd8912dae8292a`
- **Asset:** native XLM Stellar Asset Contract
  `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`
- **Demo buyer:** `GC5TCXM7XXD4JDJENLMA6NJZRUBDS6SLG7NX4PV2T5DMEFDEYIMQH6DO`
- **Demo vendor:** `GC566ZIAYLHPWMTXSFHDVSYMDTGYRRNJYXMR3VNRD5HVMJLZACML2W2P`

| Step | Transaction |
| --- | --- |
| Upload wasm | [`5a129ef1…dee8c4`](https://stellar.expert/explorer/testnet/tx/5a129ef16e558f167f41ef246e3a9db3a9b735505958fe0e1955152415dee8c4) |
| Deploy contract | [`2fa60f95…5341`](https://stellar.expert/explorer/testnet/tx/2fa60f9575e228702609b94fef39fd33b89665edfc9833fa02e3e5322fdc5341) |
| Acceptance escrow 1: lock 0.001 XLM | [`85b4222f…4699e`](https://stellar.expert/explorer/testnet/tx/85b4222f51bead01d072babf4d190bd71e9919380bbd028c275c9eed31b4699e) |
| Acceptance escrow 1: release to vendor | [`24b1d22d…71f77`](https://stellar.expert/explorer/testnet/tx/24b1d22dfe4ae0dd72e9ee27d337a79c799cfcd9782cf0d1e7d0dd0c91571f77) |
| Acceptance escrow 2: lock 0.001 XLM | [`95cd46ed…8bdf`](https://stellar.expert/explorer/testnet/tx/95cd46ed66bf31deb55ff785fabea86ab1fe89c337bd4a3808a2d4a00f458bdf) |
| Acceptance escrow 2: refund to buyer | [`37a405b3…405e`](https://stellar.expert/explorer/testnet/tx/37a405b3bc0233bb3879d8e6c3128a9e9462cdb3d2cba9cb250cd16e64eb405e) |

Previous deployment (pre-hardening, same day, kept for provenance):
contract `CBT6YILLY5RVRBSFQWWPDPLRZXPC6EWBLDD2YW26RGCSPTGTNFE2NYM6`, with lock/release and lock/refund evidence in git
history. The adapter and `.env` now point at the hardened contract.

Testnet resets wipe accounts and contracts; if these links stop resolving,
redeploy with the steps below and update this table.

## Contract behavior

```rust
create(buyer, vendor, amount /* stroops */, rule_hash /* BytesN<32> */,
       deadline /* unix secs, max 7 days out */, client_ref /* BytesN<32> */) -> Escrow
release(id, proof_hash) -> Escrow   // buyer only, while locked, before deadline
refund(id, reason) -> Escrow        // buyer anytime; anyone after deadline
get(id) -> Option<Escrow>           // read-only, no auth
get_by_ref(client_ref) -> Option<Escrow>  // recovery lookup, read-only
```

- `create` authenticates the buyer and transfers the amount from buyer to
  the contract (native XLM SAC). Zero/negative amounts, past deadlines,
  deadlines more than **7 days** out and buyer == vendor are rejected.
  The 7-day bound sits well inside the escrow entries' storage TTL
  (extended to 518,400 ledgers, ~30 days), so a locked escrow can never
  outlive its record and need restoration before settlement.
- `create` is **idempotent by `client_ref`**: the buyer picks a random
  32-byte reference before submitting; repeating create with the same ref
  and identical terms returns the existing escrow without transferring
  again (different terms are rejected), and `get_by_ref` recovers it
  read-only. This closes the ambiguous-submission hole: if confirmation
  times out after the lock landed, the adapter looks the escrow up by ref
  instead of stranding it untracked or double-locking on retry.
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
