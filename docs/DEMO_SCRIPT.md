# Coffer: Full A-to-Z Demo Video Script (ElevenLabs + Playwright)

- **Target Duration:** ~4 min 15 sec (~670 words at ~155 WPM)
- **Format:** 1920x1080 Playwright live browser recording synced to ElevenLabs voiceover
- **Coverage:** Every page, every actor (Buyer Owner, Vendor, Stranger, Delegate), every RBAC boundary, sealed-bid privacy, delegate cap enforcement, emergency recovery freeze, full settlement lifecycle, and live QDay Aevum Testnet receipts.

---

## Copy-Paste Script for ElevenLabs (Clean Voiceover Only)

Most on-chain procurement breaks in two expensive ways. When vendor quotes are public, competitors wait until the final minute and undercut by a single dollar. And when buyers are forced to lock their entire maximum budget upfront, treasury capital sits idle for weeks before a winner is even chosen.

Meet Coffer: a non-custodial sealed-bid procurement and treasury control platform built for real organizations on QDay Aevum.

Let us walk through the entire product from A to Z, covering every screen, every actor, and every permission boundary.

Starting on the landing page, visitors can explore how a live sealed tender moves across four clear stages: Open, Sealed, Reveal, and Paid. Using our real settled tender as a reference, a two-dollar maximum cap settled at one dollar twenty, saving forty percent, while an over-budget five-hundred-dollar bid was rejected automatically on reveal.

Scrolling down, Coffer lays out all four workspace roles clearly: Buyer Owner, Delegate, Vendor, and Backup Guardian. Below that is a side-by-side comparison of open procurement versus sealed tenders, highlighting zero upfront lockup, twenty-four-hour payout wallet cooldowns, forty-eight-hour silent-buyer protection, and one hundred percent deposit refunds for honest losing bidders.

Pricing is straightforward: no monthly subscriptions, zero dollars locked while bidding, and a flat zero point five percent protocol fee only when delivery is completed. Everything from frequently asked questions to full Terms, Privacy Policy, Cookie Policy, and granular Cookie Preferences is built directly into the app.

Now let us enter the application. Authentication is strictly wallet-based using cryptographic message signing. There are no custodial passwords and no fake demo keys. If no browser wallet is detected, access is blocked cleanly.

First, we sign in as Actor One: a Buyer Owner. Once verified, the sidebar loads four sections: Tenders, Vendors, Controls, and Activity, with the Buyer role badge locked to this wallet. Opening the Vendors directory, notice that buyers only have read-only access. A buyer cannot forge or register vendor handles.

Next, in Tenders, the buyer clicks New Tender and publishes a two USD8 Q4 Smart Contract Security Audit with zero dollars locked upfront. Inside the tender detail page, the buyer sees the Close Bidding and Open Reveal control, while the bid submission form is completely absent because buyers can never bid on their own tenders.

Now the buyer opens Controls to delegate day-to-day operations safely. They enter a Delegate wallet address, set a fifteen USD8 per-tender cap, a fifty USD8 rolling twenty-four-hour cap, and a two-hundred USD8 lifetime cap, with an offline emergency recovery key root anchored directly to the mandate.

Now let us switch to Actor Two: a Vendor wallet. Role-based access control applies immediately. Notice the Controls tab does not exist in the sidebar, and the New Tender button is gone. When the vendor opens the buyer's tender before registering a handle, bidding is blocked until they claim a verified identity.

In the Vendors tab, anti-lookalike validation rejects uppercase letters and invalid symbols immediately. Once the vendor registers a valid lowercase handle, it binds permanently to their wallet and unlocks their payout wallet settings with a mandatory twenty-four-hour security cooldown. Returning to the tender, the vendor submits a sealed quote of one point two USD8 along with a private proposal. Only the cryptographic commitment hash is written to the database. The quote amount and secret salt remain strictly on the vendor's device, and duplicate bids are blocked.

Next, Actor Three: an unrelated Stranger signs in with a separate buyer wallet. Opening the same tender, the stranger sees zero management buttons, zero bid form, and thanks to Row-Level Security, the vendor's one point two USD8 quote is completely invisible. Checking Controls, the buyer's delegate mandate is completely hidden from third parties.

Now watch Actor Four: the Delegate wallet signs in. Coffer automatically detects the active mandate and assigns the Delegate role. Inside Controls, the delegate sees a strictly read-only view of their spending limits with zero ability to edit caps, freeze, or revoke rules. In Tenders, when the delegate tries to open a one-hundred USD8 tender above their fifteen USD8 ceiling, it is blocked instantly. Even stronger: when the buyer triggers Freeze with Recovery Key from their own session, the mandate flips to Frozen, and the moment the delegate reloads, their New Tender access disappears completely.

Finally, let us finish the full settlement lifecycle. The buyer closes bidding and opens the Reveal window. The vendor clicks Reveal My Sealed Bid, verifying their local salt and proposal against the original hash to publish eighteen USD8. The buyer clicks Award Winner. Only the winning vendor sees the Submit Delivery form, and once delivery proof is submitted, the vendor cannot self-confirm payment. The buyer clicks Confirm Delivery and Release Payout, completing settlement with ninety-nine point five percent going to the vendor and zero point five percent to the protocol.

Opening the Activity ledger, every single action from vendor registration and emergency freeze to final settlement is recorded chronologically alongside verifiable on-chain transaction receipts on the QDay Aevum explorer.

Coffer: sealed quotes, strict treasury controls, and fair market settlement.
---

## Recording Runbook (Real On-Chain Hashes)

1. Copy `web/.env.demo.example` to `web/.env.demo` and set `VITE_COMMIT_SECONDS=120`, `VITE_REVEAL_SECONDS=40`.
2. Ensure `web/.env` has `SUPABASE_URL` and the server-only `SUPABASE_SECRET_KEY` (Project Settings ? API Keys).
3. Fund the deployer in `contracts/.env` with testnet tQDAY and at least 2 tUSD8. The recorder tops up four burner wallets from it and persists their keys in `demo/.demo-keys.json` (gitignored).
4. Start the app in demo mode: `cd web && npx vite --mode demo`.
5. Record: `cd web && node e2e/record-demo.mjs`.
6. Every create, commit, reveal, award, delivery and payout in the video now produces a real QDay Aevum transaction. The UI shows the receipt link after each step.

If the deployer is low on tUSD8, set `DEMO_FUNDER_PRIVATE_KEY` to a funded testnet key instead. Never use a mainnet key.