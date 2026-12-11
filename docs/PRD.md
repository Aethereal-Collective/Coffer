# SilentTender: Product Requirements Document (PRD)

## Objective
Enable AI procurement agents and B2B/DAO teams on QDay Aevum (Chain ID `44005`) to run private, front-running-resistant sealed-bid reverse auctions settled in `tUSD8` with zero buyer capital lockup and deterministic anti-prompt-injection guardrails.

## Core User Personas
1. **Buyer / Treasury Owner:** Configures scoped AI agent mandates (caps, expiry, CoP requirement, Post-Quantum freeze hash) and settles exact winning bids via EIP-3009 or ERC-20.
2. **AI Procurement Agent:** Publishes RFPs within mandate bounds via CLI or MCP Server (`6` tools), without ever holding unconstrained treasury funds.
3. **Vendor / Service Agent:** Registers a verified ASCII handle in `VendorRegistry`, submits sealed `keccak256` bid commitments with a refundable bond, reveals honestly, and delivers verified work for `99.5%` instant `tUSD8` payout.
4. **Hackathon Judge:** Tests the entire commit-reveal lifecycle, prompt-injection defense, and Post-Quantum emergency freeze in <60 seconds via the wallet-free **Judge Sandbox**, then inspects live Aevum Testnet proofs and the 10-trap security benchmark.

## Acceptance Criteria
- `forge test` passes 100% (unit + fuzz + 10-trap adversarial + 2 stateful invariants).
- `forge test --fork-url https://rpc-test.qday.info` passes against live `tUSD8` (`0x4565...3483`).
- Compiled bytecode passes QDay `check-shanghai.mjs` with zero Cancun opcodes.
- Web app builds cleanly (`tsc && vite build`) and deploys to Vercel via `web/vercel.json`.
