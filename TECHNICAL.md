# Technical documentation

## 1. Product summary

Final Whistle Markets is a World Cup prediction-market app whose core claim is
technical: **settlement is not a black box**. Every market is a human-readable
wrapper around a canonical predicate that resolves deterministically from TxLINE
score statistics, and every settled market emits a proof receipt showing the
exact TxLINE proof path used to unlock payouts.

## 2. Why TxLINE is required

TxLINE is the **primary and only** data source:

- **Market creation** — fixtures come from the TxLINE fixtures snapshot (or a
  TxLINE-shaped seed in replay mode).
- **Live state** — match score/corners/cards come from the TxLINE scores SSE
  stream (replayed in demo mode from a captured TxLINE-shaped log).
- **Settlement** — the winning outcome is computed from TxLINE score stats, and
  the proof is the TxLINE three-stage Merkle `stat-validation`, whose batch root
  is anchored on-chain by the TxLINE Txoracle program.

There is no secondary oracle. Remove TxLINE and the app has no fixtures, no live
state, and nothing to settle against.

## 3. Architecture

```
                         ┌──────────────────────────────────────────┐
   TxLINE API/feed  ───► │  TxlineSource  (lib/txline/source.ts)      │
   (or replay log)       │   • ReplayTxlineSource  (replayClient.ts)  │
                         │   • LiveTxlineSource     (liveClient.ts)   │
                         └───────────────┬──────────────────────────┘
                                         │ NormalizedFixture, ProofResult
                                         ▼
   ┌─────────────────────────  Store (lib/store.ts)  ───────────────────────────┐
   │  fixtures · markets · positions · receipts · version (SSE)                   │
   │  replay engine (server ticker)   market factory (lib/markets.ts)             │
   │  predicate engine (lib/predicate.ts)   Merkle verify (lib/merkle.ts)         │
   │  parimutuel payouts (lib/payout.ts)    settlement service (settleMarket)     │
   └───────────────┬───────────────────────────────────────────────┬────────────┘
                   │ DTOs (lib/api.ts → lib/dto.ts)                  │
                   ▼                                                 ▼
        Next.js API routes (app/api/*)                       SSE  /api/stream
                   │                                                 │
                   ▼                                                 ▼
        React UI (app/*, components/*) — lobby · match · keeper · receipts

   Optional on-chain settlement:
        program/final_whistle_markets ──CPI──► TxLINE Txoracle.validateStat
```

### Single Node process
The frontend and backend are one Next.js (App Router) app. The replay engine is
a `setInterval` ticker inside the store; the store is a singleton held on
`globalThis` so it survives HMR and is shared across all route handlers. This is
why the app should run as a **long-lived Node server**, not per-request
serverless (the in-memory store/ticker would not persist).

### Mapping to the brief's suggested services
| Suggested service | Where it lives |
|---|---|
| `txline-ingestor` / `replay-runner` | `Store` replay engine + `ReplayTxlineSource` |
| `market-api` | `app/api/*` route handlers |
| `settlement-worker` | `Store.settleMarket()` triggered by `/api/markets/[id]/settle` |

## 4. TxLINE endpoints and data used
See **[TXLINE_ENDPOINTS.md](TXLINE_ENDPOINTS.md)** for exact paths, auth, and
the proof payload shape.

## 5. Market predicate model

A `Predicate` (lib/types.ts) is the deterministic settlement rule:

```jsonc
{
  "type": "total_goals_over",
  "fixtureId": "17588227",
  "statRefs": [1, 2],          // TxLINE composite stat keys (home goals, away goals)
  "combinator": "add",          // single | add | subtract
  "comparison": ">",
  "threshold": 2.5,
  "period": "full_time",
  "winnerMapping": { "yes": "...", "no": "..." },
  "canonicalString": "full_time.home_goals + full_time.away_goals > 2.5"
}
```

Stat keys follow TxLINE's encoding `key = period*1000 + baseKey` and are defined
in one place: `lib/stats.ts`. Resolution (`lib/predicate.ts → resolve()`) is a
pure function: same final stats → same outcome, every time. Five templates ship:
`match_result`, `total_goals_over`, `both_teams_to_score`, `team_total_goals`,
`corners_over`. Unknown templates cannot be published (`isSupportedTemplate`).

The deterministic core is covered by `npm run test:predicate` (37 assertions:
per-fixture resolution, boundary cases, Merkle verify/tamper, parimutuel math).

## 6. Settlement flow

1. Market created with a canonical predicate and seeded parimutuel liquidity.
2. Users deposit mock USDC on an outcome before `lockTime` (kickoff).
3. Replay/live stream advances match state; markets lock at kickoff.
4. Match reaches a final game state → markets become `settlement_ready`.
5. A keeper hits `POST /api/markets/:id/settle` (permissionless).
6. `settleMarket()`:
   - fetches proof material via `TxlineSource.getStatValidation()`
     (`statKey`/`statKey2` from `predicate.statRefs`, `seq` from the last score
     event);
   - **verifies** the three-stage Merkle chain (`lib/merkle.ts`). In replay mode
     this is authoritative; a tampered stat or wrong root keeps the market in
     `proof_pending` and blocks settlement;
   - **resolves** the winning outcome from the predicate;
   - **computes parimutuel payouts** (`lib/payout.ts`) and marks positions
     won/lost;
   - **writes a receipt** (predicate, final stats, proof endpoint, Merkle root,
     stage-by-stage verification, payout summary).
7. Winners `POST /api/claim` to mark their payout claimed.

Settlement is **idempotent** — re-settling a settled market returns the existing
receipt.

## 7. Solana program

`program/programs/final_whistle_markets/src/lib.rs` (Anchor 0.32). Program id
`8wb9GJyG8SCJD3ScUpaXvf3pinwcU2dJPYLn4VuzHHKQ`.

| Instruction | Purpose |
|---|---|
| `initialize_market(market_id, lock_time, num_outcomes)` | Create the market PDA `["market", market_id]` and its vault token account `["vault", market]`. |
| `deposit(outcome, amount)` | Transfer SPL collateral into the vault, create/accumulate a `Position` PDA `["position", market, owner]`, update pools. Rejected after `lock_time`. |
| `settle_market(winning_outcome, validate_ix_data)` | Settle from the proof. **Trustless path:** if `validate_ix_data` is non-empty, CPI into `Txoracle::validateStat` with the proof accounts in `remaining_accounts`; a failing validation reverts the tx. **Demo fallback:** if empty, only the market authority may settle. |
| `claim()` | Winner withdraws `amount * total_pool / winning_pool` from the vault. Once-only (`claimed` flag). |

The CPI is built generically (`Instruction { program_id: TXORACLE, accounts:
remaining_accounts, data: validate_ix_data }` then `invoke`), so the keeper
constructs the `validateStat` instruction off-chain from the TxLINE proof and
this program enforces it on-chain without hard-coding the full Txoracle IDL. The
`txoracle_program` account is checked against the known devnet program id.

### On-chain validation status (honest scope)
- The program **builds and CPIs** into `validateStat` and gates settlement on its
  success — this is the trustless settlement primitive the track asks for.
- The exact `validateStat` argument serialization must be finalized against the
  published Txoracle IDL; until then the running app defaults to
  `SETTLEMENT_MODE=off_chain`, which fetches and verifies the same TxLINE proof
  off-chain. Both paths are labeled in the receipt (`validationStatus`,
  `rootAnchored`). We do not hide the fallback.

## 8. Demo mode

Replay is the default and is required for a reliable demo (matches finish after
the submission deadline). The replay engine consumes a captured TxLINE-shaped
match log (`lib/seed/fixtures.ts`), advancing a simulated clock and emitting the
same normalized state the live SSE stream produces. Controls
(`/api/admin/replay`) — play/pause/step/rewind/speed/reset — are surfaced in the
match page's demo bar.

## 9. Known limitations
See **[RISKS.md](RISKS.md)**.

## 10. Feedback for TxODDS
See the end of **[RISKS.md](RISKS.md)** and the submission form.
