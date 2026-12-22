# SALT — Secure Agent Lock Trust

SALT is a small pay-on-proof escrow demo for AI agents that call paid APIs on Stellar. Before a call, an agent checks the owner's spending rules and locks the quoted amount in escrow. A response that matches the owner's delivery rule triggers a release; a failed response or timeout triggers a refund.

**The escrow runs on Stellar testnet.** A Soroban contract custodies the locked XLM, releases it to the vendor on proof of delivery, and refunds the agent on failure or timeout. Deployed contract: [`CB767SYEQDP33JUJGACPTDE6GRDVTFYSJZHDUKHUC35VN6VFUYKBD2HB`](https://stellar.expert/explorer/testnet/contract/CB767SYEQDP33JUJGACPTDE6GRDVTFYSJZHDUKHUC35VN6VFUYKBD2HB) — full transaction evidence is in [`contracts/README.md`](contracts/README.md). Testnet XLM has no value and the adapter refuses mainnet. With no configuration, `npm run demo` still runs the same flow against a local simulation so anyone can try it without accounts.

## Who it's for

**First customer:** a small business or solo builder whose AI agent buys
metered data/API calls (weather, FX rates, enrichment, search) under an
owner-set budget. Today that agent either holds an unrestricted wallet —
one bad loop or compromised prompt can drain it — or a human approves
every call. SALT is the middle path: the owner pre-approves vendors,
per-call and per-day caps, and a delivery rule; the agent then buys
autonomously, but money only moves when the vendor actually delivers.

- **AI-agent builders** who want an explicit, capped purchase flow instead of giving an agent an unrestricted wallet.
- **API vendors** who want payment to depend on a pre-agreed response rule.
- **The owner** who sets the allowed vendors, maximum per call and maximum per UTC day.

## How SALT complements payment rails (x402 / MPP)

x402 and MPP solve *how an agent pays per request* — one payment per API
call, or a pre-authorised session budget settled in bulk. SALT does not
replace that rail; it is the **trust layer on top of it**. A plain
pay-per-call flow pays first and hopes the response is good. SALT locks
the quoted amount in escrow first, checks the response against the
agreed delivery rule, then releases — or refunds automatically on
failure/timeout. Owners also get guardrails (approved vendors, per-call
and daily caps) that a bare payment rail does not enforce. In a
production version the escrow release could settle over the same
x402/MPP-style flow the vendor already accepts.

## How vendors set prices and delivery rules

A vendor publishes a quote (`GET /vendor/price` in the demo): the price,
the asset, the vendor's Stellar account, and a **delivery rule** — the
exact response shape that counts as delivered (HTTP status, required
fields and types; see `src/delivery-rule.js`). The rule is hashed
(SHA-256 of its canonical form) and that hash is locked into the escrow,
so neither side can move the goalposts after payment is committed. The
owner approves a vendor *and its exact rule* in `policy.json`; if a
vendor changes its price above the cap or alters the rule, the agent
refuses before any escrow opens. The vendor serves the paid endpoint
only for a locked escrow matching its price, account, deadline and rule
hash, and returns the SHA-256 of its raw response bytes, which the
agent verifies before releasing.

## Trust boundary — precisely

- **The Soroban contract enforces:** custody of the locked XLM, buyer-only
  release before the deadline, buyer refund anytime / anyone refund after
  the deadline, a maximum 7-day deadline window (well inside the storage
  TTL, so a lock can never outlive its record), single settlement
  (locked → released | refunded, never both), and idempotent creation via
  a client reference so an ambiguous submission timeout can be recovered
  by lookup instead of stranding or double-locking funds.
- **The agent checks delivery off-chain:** status code, escrow ID,
  response fields/types against the delivery rule, and the response hash.
  The proof hash stored on release is evidence of *which bytes* were
  accepted — it is **not** an oracle, not TLSNotary, and not proof the
  response is true or that the vendor's server produced it.
- **Owner caps are local policy, not contract-enforced.** `policy.json`
  limits live in the agent process; a compromised agent host could ignore
  them. Moving caps on-chain (owner-signed policy the contract checks) is
  the honest next step, not a current claim.

## Run it

Requirements: Node.js **22.12 or newer** and npm.

```sh
npm ci
npm run demo
```

`npm run demo` runs the success, vendor-failure, silent-timeout, per-call-cap and daily-cap paths in memory. It exits non-zero if an outcome differs from what SALT expects. No server, wallet, private key, testnet account or environment variable is needed.

To use the interactive dashboard instead:

```sh
npm start
```

Then open [http://localhost:8787](http://localhost:8787). Pick **Try success**, **Try failure** or **Try timeout**. The page shows the escrow status and amount, the spending cap, the outcome and response hash. The same process serves the demo vendor at `/vendor/price` and `/vendor/quote`.

For automated checks:

```sh
npm test
```

`npm run reset` deletes `data/` and its local demo history. It does not affect a Stellar account or network.

## Demo API

- `GET /vendor/price` — returns the quote, its asset, vendor account and delivery rule.
- `GET /vendor/quote?mode=ok` — the one paid endpoint. Requires `x-salt-escrow: <id>` for an existing, locked escrow whose vendor, price, deadline and delivery-rule hash match. A valid response includes `x-salt-response-hash`, the SHA-256 of its exact raw JSON bytes.
- `GET /vendor/quote?mode=fail` — answers HTTP 502; the delivery check fails and the agent requests a refund.
- `GET /vendor/quote?mode=silent` — does not answer; the agent stops waiting at the escrow deadline and requests a refund.

The XLM-USD quote is a **fixed sample value**, not a live market price. The response hash proves that the bytes match the vendor's hash header; the delivery rule checks the status, escrow ID, selected fields and types. This is **not** TLSNotary, a trusted oracle, proof that a price is true, or proof that the vendor's server produced the response. The local demo's vendor and agent run in one trusted process.

## Owner limits

Edit `policy.json` to set:

- `maxPerCall` — maximum XLM amount for one purchase.
- `maxPerDay` — maximum locked or released amount for the current UTC day. Refunded amounts do not count.
- `approvedVendors` — vendor accounts and the exact delivery rule the owner permits.

Amounts are decimal strings in XLM and are converted to integer stroops for calculations; they are never calculated as floating-point values. The demo offer and its delivery rule are in `src/vendor.js`, so an offer change must also be reflected in `policy.json`. An unapproved vendor or a changed rule is refused before an escrow is created.

Local policy/history files are not an owner-authentication system. This is a single-process development demo, not a hardened multi-user service.

## Escrow interface and Stellar testnet

The rest of the code talks to the four-method interface documented in `src/escrow/interface.js`:

```js
createEscrow({ buyer, vendor, amount, ruleHash, deadline })
release(id, proofHash)
refund(id, reason)
getEscrow(id)
```

`src/escrow/local.js` implements it as a **simulation** for the zero-config demo. `src/escrow/stellar.js` implements it against the deployed Soroban contract on **Stellar testnet**: setting `SALT_ESCROW=stellar` (with `.env` configured) locks, releases and refunds real testnet XLM, and the dashboard shows the real transaction hashes.

To run on testnet:

```sh
npm run testnet:setup   # fresh friendbot-funded testnet accounts -> .env
# point SALT_STELLAR_CONTRACT_ID in .env at the deployed contract above,
# or build + deploy your own (see contracts/README.md)
set -a; . ./.env; set +a
SALT_ESCROW=stellar npm run test:escrow   # acceptance test against testnet
SALT_ESCROW=stellar npm start             # dashboard flow on testnet
```

Keys come from the environment only; no secret belongs in this repo. See [`contracts/README.md`](contracts/README.md) for the contract behavior, deployed evidence and redeploy steps.

**Live-demo fallback:** if testnet/RPC is unavailable during a demo,
`npm run demo` and `npm start` (without `SALT_ESCROW`) run the identical
flow against the local simulation, clearly labelled as simulated in the
UI, and the transaction evidence table in `contracts/README.md` shows
the recorded testnet runs. The acceptance test is skipped in the default
`npm test` suite by design — it only runs via `npm run test:escrow`
against real testnet with funded accounts from `npm run testnet:setup`.

## Honest limits

- **Testnet only.** The contract is deployed on Stellar testnet with valueless test XLM; nothing here has run on mainnet, and the adapter refuses a mainnet passphrase. The default local demo remains a simulation — its IDs are not on-chain.
- The owner's policy is local configuration, not enforced by a deployed contract or authenticated owner account. A restarted local demo reads `data/`; it does not provide tamper-proof storage.
- The vendor/agent sample runs in one process, the demo vendor's quote is fixed, and a response hash does not prove truth, authorship or transport integrity. The delivery-rule check is only a check of the agreed response shape.
- The demo does not implement general-purpose crypto escrow, production key management, dispute resolution, TLSNotary, multi-vendor settlement or concurrent multi-user authorization.
- The hackathon rules require an eligible entrant to meet age, sanctions, local-law and other conditions. Nigeria is not named among the excluded jurisdictions in the rules, but **team eligibility has not been individually verified**. Check each member's circumstances and the current official rules; this README makes no eligibility claim.

## Project layout

```text
policy.json              owner limits, vendors and delivery rule
src/vendor.js            demo paid API
src/agent.js             quote → policy → lock → call → verify → settle
src/delivery-rule.js     canonical rule hash and raw-response check
src/escrow/interface.js  exact four-method adapter contract
src/escrow/local.js      simulated implementation used by the demo
src/escrow/stellar.js    Stellar testnet adapter (Soroban contract)
src/stellar-submit.js    submit + confirm, incl. fee-bump for testnet rent
src/dashboard.js         JSON state and purchase routes
public/index.html        responsive dashboard
contracts/salt-escrow/   Soroban escrow contract (Rust)
contracts/README.md      deployed evidence + reproduce steps
scripts/                 testnet account setup + contract deploy
```

SALT is original work for this project and is not a copy of another product.
