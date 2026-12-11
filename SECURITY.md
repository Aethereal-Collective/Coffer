## 0. Application Authentication & Database Authorization

The web application previously read the wallet identity from the browser-controlled `x-coffer-wallet` header. That is spoofable and has been removed.

- The browser signs a domain-bound sign-in message with the wallet.
- A server endpoint (`supabase/functions/coffer-auth` or `web/api/coffer-auth.ts`) verifies the EIP-191 signature with `viem`, checks address/message freshness, then uses the server-only Supabase secret key to create/find an Auth user with `app_metadata.wallet_address` and issue a one-time OTP. The browser exchanges it for a normal Supabase Auth session. A legacy HS256 JWT path is also supported.
- Supabase RLS policies read only `auth.jwt() ->> 'wallet_address'` or `auth.jwt() -> 'app_metadata' ->> 'wallet_address'` through `public.jwt_wallet()`. No request header is trusted for authorization.
- The old `public.request_wallet()` helper is dropped by `supabase/migrations/20261210_jwt_wallet_rls.sql`.

The server-only Supabase secret key (`SUPABASE_SECRET_KEY`) is used to create the Auth user and OTP. Never expose it with a `VITE_` prefix.
# SilentTender Security Architecture & Threat Model

This document records the security invariants, attack-surface mitigations, and verification suite for **SilentTender** (`contracts/src/VendorRegistry.sol` and `contracts/src/SilentTender.sol`) on QDay Aevum (Chain ID `44005`, Shanghai EVM).

## 1. Fund Safety & Solvency Invariants

| Invariant | Enforcement Mechanism | Verified By |
| :--- | :--- | :--- |
| **Zero Buyer Lockup During Bidding** | `createRFP` pulls `0 tUSD8` from `buyerOwner`. Funds remain in the buyer's wallet until `awardAndSettle` / `awardAndSettleWithAuthorization` pulls exact `winningBid`. | `test_FullLifecycle_SealedBid_PromptInjectionBlocked_GaslessEIP3009` |
| **Continuous Token Solvency** | Contract `tUSD8` balance always covers `sum(claimableCredits) + sum(activeEscrows)`. Pull-payment `withdrawCredits()` eliminates push-transfer DoS. | `invariant_ContractBalanceCoversAllCreditsAndEscrows` (128,000 calls, 0 reverts) |
| **Deterministic Max Budget Ceiling** | `revealBid` rejects any `bidAmount > rfp.maxBudget` and emits `BidRejectedOverBudget`. No LLM or rogue vendor can bypass `maxBudget`. | `invariant_WinnerNeverExceedsMaxBudget` (128,000 calls), `testFuzz_OverBudgetBidAlwaysRejected` |
| **Shanghai EVM Compliance** | Compiled with `solc 0.8.24` and `evm_version = "shanghai"`. Verified zero Cancun opcodes (`MCOPY`, `TSTORE`, `TLOAD`) via QDay `check-shanghai.mjs`. | `tools/check-shanghai.mjs` (`4 bytecode blobs checked: Shanghai-safe`) |

## 2. Adversarial Attack Mitigations (10/10 Traps Blocked, `0.000 tUSD8` Loss)

1. **Prompt-Injection Over-Budget Bid:** Deterministically rejected on-chain in `revealBid()`.
2. **Bid Front-Running / Tampered Reveal:** `keccak256(abi.encodePacked(rfpId, vendor, bidAmount, proposalHash, salt))` reverts with `CommitHashMismatch`.
3. **Unverified Sybil Vendor:** Blocked by `VendorRegistry.isVerifiedVendor(vendor)` (Confirmation of Payee).
4. **Lookalike / Homoglyph Handle Spoofing:** `VendorRegistry` restricts handles to strict ASCII `[a-z0-9-]`, length 3..32, no leading/trailing/double hyphens.
5. **BEC Instant Payout Hijack:** `proposePayoutWalletChange` enforces a 24-hour public cooldown before `executePayoutWalletChange`.
6. **Compromised AI Agent Overspend:** `ProcurementMandate` enforces per-RFP cap, rolling 24-hour cap, lifetime cap, expiry, and 1-tx `revokeMandate()`.
7. **Stolen ECDSA Owner Hot Key:** `emergencyFreezeWithPQPreimage()` lets any caller holding the quantum-resistant hash preimage immediately freeze the mandate without the owner's ECDSA key.
8. **Griefing Non-Reveal Spam:** Unrevealed bid bonds are slashed to `buyerOwner` and recorded in `VendorRegistry.slashedCount`.
9. **Missed Delivery Abandonment:** `reclaimOnMissedDelivery()` returns 100% of escrowed `winningBid` plus the winner's bond to `buyerOwner`.
10. **EIP-3009 Signature Replay:** Consumed nonces revert inside `tUSD8.receiveWithAuthorization` (`AUTH_ALREADY_USED`).

## 11. Web Authentication Hardening (Production)

- **One-time sign-in nonces:** every wallet signature is bound to a 16-hex nonce that is inserted into public.auth_nonces (service-role only) and rejected on reuse. Run supabase/migrations/20261212_auth_nonces.sql before deploying.
- **Origin allowlist:** set APP_ORIGIN (comma-separated) so the auth endpoint rejects foreign Origin values instead of advertising Access-Control-Allow-Origin: *.
- **No client secrets:** only VITE_ variables are bundled. SUPABASE_SECRET_KEY, SUPABASE_DB_PASSWORD and SUPABASE_DB_URL must never be present in the frontend build or repository. Rotate any key that was ever exposed.
- **Env-configured contracts:** the frontend reads VITE_AEVUM_*, VITE_TUSD8_ADDRESS, VITE_SILENT_TENDER_ADDRESS, and VITE_VENDOR_REGISTRY_ADDRESS, so a redeployed contract only requires an environment change.
- **PQ leaf consumption:** configureMandate now preserves pqUsedLeaves and spend accounting; re-anchoring the same WOTS root keeps consumed leaves, so a one-time signature cannot be replayed after an unfreeze.
