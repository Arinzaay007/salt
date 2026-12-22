# SALT — Secure Agent Lock Trust

SALT is a small pay-on-proof escrow demo for AI agents that call paid APIs on Stellar. Before a call, an agent checks the owner's spending rules and locks the quoted amount in escrow. A response that matches the owner's delivery rule triggers a release; a failed response or timeout triggers a refund.

**Today this repo is a local, simulated demo. The Stellar/Soroban escrow is a clearly marked, unimplemented hand-off for our teammate `demon`. The demo does not move XLM, create a Stellar transaction, or use a wallet.** There are no fake transaction hashes. A working Stellar testnet integration, contract ID and real testnet transaction hashes are still required before we can claim on-chain functionality or submit on-chain evidence.

## Who it's for

- **AI-agent builders** who want an explicit, capped purchase flow instead of giving an agent an unrestricted wallet.
- **API vendors** who want payment to depend on a pre-agreed response rule.
- **The owner** who sets the allowed vendors, maximum per call and maximum per UTC day.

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

## Escrow interface and Soroban hand-off

The rest of the code talks to the four-method interface documented in `src/escrow/interface.js`:

```js
createEscrow({ buyer, vendor, amount, ruleHash, deadline })
release(id, proofHash)
refund(id, reason)
getEscrow(id)
```

`src/escrow/local.js` implements it as a **simulation**, persisted by `npm start` under ignored `data/`. `src/escrow/stellar.js` is deliberately **not wired**: setting `SALT_ESCROW=stellar` fails closed. `contracts/README.md` records the expected contract behavior and the hand-off. Do not treat local IDs, amounts or null transaction fields as on-chain evidence.

The intended Stellar adapter is testnet-only and must use environment-provided credentials; no secret or private key belongs in this repo. See [`contracts/README.md`](contracts/README.md) for the hand-off. Until that integration runs, this repo does not satisfy the hackathon's on-chain evidence requirement.

## Honest limits

- **No Stellar transaction is made today.** No Soroban contract, account funding, wallet signing, testnet transaction, contract ID or on-chain proof is included. The simulated escrow and its IDs are not on-chain.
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
src/escrow/stellar.js    TODO hand-off; fails closed
src/dashboard.js         JSON state and purchase routes
public/index.html        responsive dashboard
contracts/README.md      Soroban integration hand-off
```

SALT is original work for this project and is not a copy of another product.
