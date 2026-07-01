# Risks, fallback modes & known limitations

We follow the brief's guidance: **don't hide the fallback** — honest scope
control over a vague claim.

## Compliance
- **Demo only — not real-money wagering.** Mock/devnet SPL collateral ("mock
  USDC") only. App chrome and docs state this.
- The internal **TxLINE credit token is never used** for staking, pools, or
  transfers — collateral is a generic devnet SPL, per the track's
  "No P2P Asset Transfers" rule.
- No jurisdiction-specific launch claims; not marketed as a public book.

## Settlement modes (both wired, labeled in the receipt)
| Mode | Trust model | When |
|---|---|---|
| `off_chain` (default) | App fetches the TxLINE proof and verifies the three-stage Merkle chain off-chain, then settles app escrow. | Running default; the demo path. |
| `on_chain` | `final_whistle_markets` program (deployed to devnet) CPIs into TxLINE `validateStat`; a bad proof reverts the tx and the market cannot settle falsely. | `SETTLEMENT_MODE=on_chain` once the `validateStat` arg serialization is finalized against the Txoracle IDL. |

The receipt always shows `validationStatus` and `rootAnchored`, so a viewer can
see whether a given settlement was off-chain or on-chain, and whether the batch
root was app-generated (replay) or anchored (live).

## Auth model (intentional for the demo)
- **Off-chain claim is wallet-as-identity.** In `off_chain` mode the API records
  positions by wallet address and the claim endpoint checks `position.wallet ==
  wallet` (no signature). This is deliberate so the built-in demo wallet works
  with zero setup. The trustless guarantee lives in `on_chain` mode, where the
  Solana program requires the owner's signature to claim.
- **Replay/admin endpoint** (`/api/admin/replay`) is open by default so judges can
  drive the demo. Set `ADMIN_TOKEN` to require an `x-admin-token` header on any
  shared deployment.

## Hardening from internal review
A multi-agent adversarial review (settlement math, store/concurrency, API guards,
React data flow, on-chain program) was run and its confirmed findings fixed:
parimutuel flooring **dust is now redistributed** to conserve the pool;
`settleMarket` serializes concurrent calls with an in-flight lock; the on-chain
payout uses a **checked u64 conversion** instead of a truncating cast; client
data fetching aborts stale in-flight requests; and transient UI messages
auto-dismiss. Items judged not-a-bug-for-this-build (e.g. `init_if_needed` with
no close instruction) are documented above rather than changed.

## Known limitations
1. **On-chain `validateStat` ABI.** The program builds and CPIs into `validateStat`
   generically (`remaining_accounts` + serialized ix data) and gates settlement on
   its success, but the exact argument serialization (FixtureSummary / MerkleNode
   / Predicate / StatProof) must be finalized from the published Txoracle IDL
   before flipping `on_chain` on mainnet/devnet. Off-chain verify is the labeled
   interim path.
2. **Stat-key encoding — CONFIRMED.** The `period*1000+base` mapping in
   `lib/stats.ts` was verified against the live `Stats` map (goals/yellows lined up
   exactly), so this is no longer an assumption. Still isolated in one file if TxLINE
   ever changes it.
3. **Live match categorization is heuristic.** `GameState` is always `"scheduled"`
   in the feed, so live/finished is inferred from `StatusId` (5 = FT) + kickoff age
   (<3h) + feed freshness (event within 25 min). A genuinely live match with a stale
   feed could briefly read as finished; the 30s poll corrects it. Matches with no
   score coverage default to finished, never live.
4. **Live data changes over time.** Because it's the real feed, the set of
   live/upcoming/finished shifts as matches play — record demos of settlement on a
   finished match. Free-tier token access ends 2026-07-19.
5. **Live off-chain Merkle re-derivation.** Our Merkle verifier is authoritative
   for replay-generated proofs (our hashing). For *live* proofs the authoritative
   check is the on-chain `validateStat`; the off-chain verifier does a best-effort
   reconstruction only. This is explicit in `liveClient.ts` and the receipt.
4. **In-memory store.** State (markets, positions, receipts) lives in a single
   Node process and resets on restart — ideal for a deterministic demo, but it
   means the web app must run as a long-lived server, not per-request serverless.
   The Solana program is the durable source of truth in `on_chain` mode.
5. **Single active replay.** The demo replays one fixture's match at a time;
   starting another pauses the previous.
6. **SBF build + path spaces.** This checkout's directory name contains a space,
   which the Solana SBF toolchain rejects. Build `program/` from a space-free path
   (documented in README).

## Risk register
| Risk | Impact | Mitigation |
|---|---|---|
| Live matches don't align with judging | Empty demo | Replay-first; demo never needs a live match. |
| CPI validation ABI incomplete | On-chain claim weakens | Off-chain proof verify fallback, clearly labeled; program still compiles & CPIs. |
| Betting legal concerns | Submission risk | Devnet/mock collateral + demo-only language. |
| Too many market types | Shallow MVP | 5 focused, fully-tested templates. |
| Wallet/devnet friction | Judges can't test | Built-in demo wallet; full read-only flow without a wallet. |
| TxLINE proof shape changes | Settlement breaks | All TxLINE parsing isolated in `lib/txline/` + `lib/stats.ts`. |

## TxLINE API feedback (captured while building)
**Liked most**
- Single normalized JSON schema across fixtures/scores/odds made mapping to a
  predicate model straightforward.
- The three-stage `stat-validation` proof is a genuinely strong primitive — being
  able to settle from `statKey`/`statKey2` with a daily root that's anchored
  on-chain is exactly what a trustless settlement engine needs.
- Guest-JWT + `X-Api-Token` two-token auth and the World Cup free tier made
  getting started low-friction.

**Friction**
- The exact byte/serialization layout of the on-chain `validateStat` arguments
  (FixtureSummary / Predicate / StatProof) wasn't obvious from the prose docs; a
  copy-paste Anchor CPI example or a published client crate would have removed
  the biggest unknown in the on-chain path.
- The 8 base stat-key ordering for soccer isn't enumerated explicitly in the
  HTML docs (it's referenced as a PDF); enumerating `baseKey → {stat, participant}`
  inline would prevent the assumption we had to document.
- The scores SSE record is described by field names but a couple of full example
  payloads (a goal event, a final event) would speed up integration.
