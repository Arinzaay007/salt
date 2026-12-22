# SALT — Secure Agent Lock Trust

Pay-on-proof escrow for AI agents on Stellar.

An AI agent's payment for an API/data/service call locks in escrow first.
If the vendor delivers what was promised (verifiable response matching the
agreed delivery rule), escrow releases to the vendor. If delivery fails or
times out, escrow refunds the agent automatically. Owners set guardrails:
max per call, max per day, approved vendors only.

Built for Stellar Hacks: Full Orbit (closes 29 Dec 2026). Testnet only.

## Run the demo
```bash
npm run demo       # one command: vendor API + agent scenarios (ok / fail / silent)
npm start          # vendor API + dashboard only, on http://localhost:8787
```

## How it works
1. Owner sets caps (per call / per day / approved vendors).
2. Agent reads the vendor price, checks caps, locks payment in escrow
   with a delivery rule and deadline.
3. Agent calls the vendor API.
4. Response checked against the delivery rule.
5. Pass -> release to vendor. Fail/timeout -> automatic refund.
6. Dashboard shows escrows, status, tx hashes, spend vs cap.

## Status / honest limits
- Escrow interface in `src/escrow.js`; Soroban contract wiring in
  `contracts/` (Stellar testnet) — see BRIEF.md.
- Proof in MVP = delivery-rule / response-hash check, not full TLSNotary.
- No mainnet funds, no fiat rails, no cards, no KYC claims.
