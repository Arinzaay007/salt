# Arena prompt 1 — paste this to Arena.ai Agent Mode
# (Arinze: connect Arena to the shared GitHub repo first, then paste)

You are building with me for Stellar Hacks: Full Orbit (closes 29 Dec 2026).
Read the repo brief first. Product: pay-on-proof escrow for AI agents on
Stellar — an agent locks payment in escrow before calling a paid API; if the
vendor delivers what was promised (verifiable response matching the agreed
delivery rule), escrow releases to the vendor; if delivery fails or times
out, escrow refunds the agent automatically. Owner spending caps: max per
call, max per day, approved vendors only.

Your task in this first session: scaffold the project in this repo on a new
branch and open a pull request. Include:
1. README.md — what it is, who it is for, how to run, honest limits.
2. A demo vendor API (Node/Express) with one paid endpoint that can succeed
   and fail on demand, returning a signed/hashable response.
3. An agent client that: reads the price, checks owner caps, locks escrow,
   calls the API, verifies the response against the delivery rule, then
   triggers release or refund.
4. A simple dashboard page showing escrows, status, and spend vs cap.
5. Leave a clearly marked module for the Stellar/Soroban escrow integration
   (my teammate demon wires the on-chain part) with the exact interface you
   expect: createEscrow, release, refund, getEscrow.

Rules: original code and name only — do not copy any existing project.
No secrets, API keys or private keys in code. Testnet only. Do not claim
features that do not run. Keep it simple and working over fancy.
