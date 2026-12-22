# FULL BRIEF — Stellar Full Orbit build (name TBD)
Agreed on voice call Tue 22 Dec 2026 with Arinze.
Hackathon: Stellar Hacks: Full Orbit (DoraHacks). Submissions close
Tue 29 Dec 2026 21:00 WAT. Target: submit Mon 28 Dec with a buffer day.
Prize pool $10,000 in XLM, top 10 paid. Judging /100: working product 30,
innovation 25, market fit 25, code quality 20. Only work done during the
hackathon window (14–29 Dec) is scored.

## What we are building, in one line
Pay-on-proof escrow for AI agents on Stellar: an agent's payment for an
API/data/service call locks in escrow first and is only released to the
vendor when delivery is proven — failure or timeout refunds automatically.

## The problem
AI agents now have wallets and pay per API call (x402 / MPP are live on
Stellar mainnet). But plain pay-per-call means: if the API fails, returns
garbage, or never answers, the money is already gone. Owners also fear an
agent spending without limits. There is no trust layer between agent and
vendor. That is the gap. (Pattern learned from Colosseum World's Fair
Tempo winners Fermata + Tempex; original code, name and branding — we do
not copy them, and this is NOT WinkPay or anything WinkPay-like.)

## Who it is for
1. Agent owners (businesses/devs running AI agents that buy data/APIs):
   budget caps, approved vendors, automatic refunds.
2. API vendors: guaranteed payment the moment delivery is proven.
Demo story: a Nigerian business agent buying a paid data/API service —
if the vendor fails, the business does not lose money.

## How it works, step by step
1. Owner sets guardrails: max per call, max per day, approved vendors.
2. Agent wants a paid API call. It reads the price.
3. Agent locks the payment in the Soroban escrow contract on Stellar
   testnet, with a delivery rule and a deadline pinned to the escrow.
4. Agent calls the vendor API.
5. The response is checked against the delivery rule (valid response /
   proof hash matches what was promised).
6. PASS -> escrow releases to the vendor. Transaction hash recorded.
7. FAIL or TIMEOUT -> escrow refunds the agent automatically.
8. Dashboard shows every escrow: locked, released, refunded, amount,
   vendor, tx hash, and spend against the owner's cap.

## What we ship (MVP)
1. Soroban escrow contract (Rust, Stellar testnet): create/fund escrow,
   release on proof, refund on failure/timeout, owner caps enforced.
2. Demo vendor API (Node/Express): one paid endpoint with success,
   failure and silent/timeout modes so judges see all three paths.
3. Agent client: price discovery, cap check, escrow lock, API call,
   proof verification, release/refund trigger.
4. Dashboard (web page): escrows, status, tx hashes, spend vs cap.
5. Public GitHub repo + README: what/who/how to run in one command,
   contract ID + example tx hashes, honest limits section.
6. Submission pack for DoraHacks + optional short demo video.

## What we are NOT building
No WinkPay revival, no @handle remittance, no fiat on/off-ramp, no cards,
no KYC claims, no mainnet money. Testnet only. Nothing we cannot prove
with a transaction hash.

## Roles
- Arinze: captain. Picks name, approves scope, connects Arena to the
  shared GitHub repo, pastes demon's prompts into Arena, tests, submits.
- Arena.ai Agent Mode: builds in the shared repo on its branch / PR
  (scaffold, vendor API, agent client, dashboard) from demon's prompts.
- demon: writes the prompts/commands, reviews Arena's code, builds/wires
  the Soroban escrow contract + Stellar testnet proof, tests everything,
  prepares README + submission pack.
No secrets/API keys/private keys into Arena or the repo. Repo is public.

## Timeline
- 22 Dec: brief locked, shared repo created, Arena prompt 1 sent.
- 23–24 Dec: Arena scaffold + vendor API + agent client; demon starts
  Soroban escrow contract.
- 25–26 Dec: wire escrow to agent flow on testnet; dashboard; three demo
  paths working (release / failure refund / timeout refund).
- 27 Dec: polish, README, tx hashes, demo video if time.
- 28 Dec: submit on DoraHacks. 29 Dec 21:00 WAT hard close.

## Risks / honest limits
- Agent-payments lane is crowded; our edge is proof + refund + caps,
  not another plain pay-per-call clone.
- Proof in MVP = delivery rule / response hash check, not full TLSNotary.
  Say so honestly in README.
- Nigeria eligibility: verify in official Stellar rules before heavy
  building; do not claim verified until checked.
- Name not chosen yet — Arinze picks before submission.
