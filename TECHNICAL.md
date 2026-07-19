# Technical documentation

## 1. Product summary

Final Whistle Markets is a **high-frequency sports exchange** — a Living Market
Graph for the World Cup. The atomic action is **Trade** (buy *and* sell implied
probabilities mid-match). TxLINE events update match truth and spawn resolvable
moment markets, but they never fabricate fills, volume, or exchange-price
movement. Only committed LMSR trades move an open book. Meso markets settle
from verifiable TxLINE Merkle proofs; the separately labeled devnet lifecycle
demonstrates `settle_market` CPI into Txoracle `validate_stat` and escrow release.

## 2. Why TxLINE is required

TxLINE is the **primary and only** data source:

- **Fixtures / markets** — the real World Cup schedule comes from
  `GET /api/fixtures/snapshot` (competition `72`).
- **Live state** — scores/corners/cards come from `GET /api/scores/snapshot/{id}`
  (polled every 30s for in-play matches).
- **Settlement** — the winning outcome is computed from TxLINE score stats and
  proven by the three-stage Merkle `GET /api/scores/stat-validation`, whose
  batch root is anchored on-chain by the TxLINE Txoracle program.

Remove TxLINE and there are no fixtures, no live state, and nothing to settle.

## 3. Architecture

```
                       ┌───────────────────────────────────────────┐
  TxLINE API      ───► │  TxlineSource  (lib/txline/source.ts)       │
  (or replay log)      │   • LiveTxlineSource  (liveClient.ts)       │
                       │   • ReplayTxlineSource (replayClient.ts)    │
                       └───────────────┬───────────────────────────┘
                                       │ NormalizedFixture, ScoreState, ProofResult
                                       ▼
  ┌────────────── Live runtime + private replay runtimes ────────────────────┐
  │ ingestEvent → phase/intensity curator → persistent causal market DAG      │
  │ canonical live never replaced · replay:<sessionId> isolated per browser   │
  └───────────────┬────────────────────────────────────────────┬──────────────┘
                  │                                            │
                  ▼                                            ▼
       ExchangeRepository                           Settlement / Merkle
       Postgres in Railway                          optional recorded CPI
       markets · trades · positions · receipts
                  │ DTOs (lib/api.ts → lib/dto.ts)               │
                  ▼                                              ▼
        Next.js API routes (app/api/*)             scoped deltas /api/stream
                  │                                              │
                  ▼                                              ▼
        React UI — lobby · match/trade · portfolio · keeper · receipts

  Optional on-chain settlement:
        program/final_whistle_markets ──CPI──► TxLINE Txoracle.validateStat
```

### Runtime and durability boundaries
Frontend + backend are one long-lived Next.js Node service. A `RuntimeRegistry`
owns one canonical `LiveMatchRuntime` and an isolated `ReplayRuntime` per
HttpOnly replay-session cookie. Mutable exchange state is committed through an
`ExchangeRepository`: Railway uses Postgres with runtime, market, account,
position, trade, fixture, event, and replay-session records; local development
can use the process-local adapter. Quotes carry a market revision and trades use
an idempotent client order ID. Railway runs a single replica while the live
ingestion leader is guarded by a PostgreSQL advisory lock.

The browser receives a snapshot followed by runtime-scoped SSE envelopes.
Ordinary events patch only the affected scoreboard, graph, market, trade, proof,
or source-health topic. A recording checkpoint reduces every captured event in
sequence but emits one terminal authoritative replay patch, preventing a burst
from exposing mixed final-score/open-market UI.

## 4. Live TxLINE integration

`lib/txline/liveClient.ts`. Auth: `POST /auth/guest/start` → guest JWT, then
every call carries `Authorization: Bearer <jwt>` + `X-Api-Token: <token>`.

Real-feed specifics we handle (confirmed against the live API — see
[TXLINE_ENDPOINTS.md](TXLINE_ENDPOINTS.md)):
- `StartTime`/`Ts` are **milliseconds** → ÷1000.
- Proof hashes are **byte arrays** → hex.
- World Cup is **competition 72**; fixtures are pulled over a past + forward
  window and deduped.
- The per-event `Stats` map is keyed by the composite `period*1000 + base`
  encoding (keys 1..8 for the two participants) — exactly `lib/stats.ts`.
- `GameState` is uselessly always `"scheduled"`, so **match category** is derived
  in the store: `upcoming` if kickoff is future; `live` only within ~3h of kickoff
  **and** with active feed evidence (running clock or an event in the last 25 min);
  otherwise `finished`. This is why a match that ended 40h ago is never "live".

## 5. Market pricing — LMSR AMM

`lib/amm.ts`. Each market holds a share-quantity vector `q` (one per outcome) and
a liquidity parameter `b`:

```
price_i(q) = exp(q_i/b) / Σ_j exp(q_j/b)          # always sums to 1
C(q)       = b · ln( Σ_j exp(q_j/b) )              # cost function
buy Δ of i => cost      = C(q + Δ·e_i) − C(q)
sell Δ of i => proceeds = C(q) − C(q − Δ·e_i)
```

Buying raises an outcome's price and lowers the others; the book is always
liquid. Users hold **shares** with a cost basis; a winning share redeems at 1
mock-USDC at settlement, a losing share at 0. Balances, holdings and P&L are
persisted through the exchange repository. Starting prices are seeded from real
StablePrice when returned; otherwise the UI explicitly labels the neutral/model
prior. Historical events never seed fake volume or silently rewrite `q`.

## 6. Market predicate model

A `Predicate` (lib/types.ts) is the deterministic settlement rule:

```jsonc
{
  "type": "total_goals_over",
  "fixtureId": "17588231",
  "statRefs": [1, 2],          // composite TxLINE stat keys (home/away goals)
  "combinator": "add",
  "comparison": ">",
  "threshold": 2.5,
  "period": "full_time",
  "canonicalString": "full_time.home_goals + full_time.away_goals > 2.5"
}
```

Resolution (`lib/predicate.ts → resolve()`) is pure: same final stats → same
outcome. Five templates ship; unknown templates cannot be published.

## 7. Settlement flow

1. An observed `game_finalised`/period `100` record, or legacy final status `5`,
   supplies a real sequence and moves compatible markets to `settlement_ready`.
2. A keeper POSTs `/api/markets/:id/settle` (permissionless).
3. `store.settleMarket()` (serialized per market by an in-flight lock):
   - fetches the proof via `TxlineSource.getStatValidation()` (`statKey`/`statKey2`
     from the predicate, `seq` from the latest score event);
   - **replay** proofs are verified off-chain against the app-generated root;
   - **live** proofs are authenticated TxLINE proofs (root anchored by Txoracle);
   - **resolves** the winning outcome from the predicate;
   - marks winning holdings redeemable (`shares × 1 mUSDC`), losers 0;
   - when `SETTLEMENT_MODE=on_chain` + `SOLANA_KEEPER_SECRET`: calls
     `lib/solana/settle.ts` → init market PDA if needed → `settle_market` CPI
     into `validate_stat` → stores real `settlementTx` on the receipt
     (soft-fails to off-chain label if CPI unavailable);
   - writes a **receipt** (predicate, final stats, proof endpoint, root,
     `rootAnchored`, payout summary, optional explorer tx).
4. Winners redeem via `/api/claim`, crediting their balance. Settlement is
   idempotent.

**Dual-rail:** LMSR trading settles the durable mock-USDC application ledger.
The Mexico–England walkthrough verifies a local replay root and never claims a
CPI. The separate USA–Belgium panel presents stored real explorer signatures
for escrow initialization, deposit, non-authority settlement with
`validate_stat` CPI, and winner claim.

## 8. Solana program

`program/programs/final_whistle_markets/src/lib.rs` (Anchor 0.32).
**Deployed to devnet** — see [README](README.md#-live-on-devnet).

| Instruction | Purpose |
|---|---|
| `initialize_market(market_id, lock_time, num_outcomes)` | Market PDA `["market", id]` + vault token account `["vault", market]`. |
| `deposit(outcome, amount)` | SPL collateral → vault; accumulate a `Position` PDA. |
| `settle_market(winning_outcome, validate_ix_data)` | **Trustless:** CPI into `Txoracle::validateStat` with the proof accounts in `remaining_accounts` — a failing validation reverts the tx. **Fallback:** if no proof data, only the market authority may settle. |
| `claim()` | Winner withdraws `shares · total / winning` from the vault; once-only. |

The CPI is built generically (`Instruction { program_id: TXORACLE, accounts:
remaining_accounts, data }` + `invoke`), so the keeper constructs the
`validateStat` instruction off-chain from the TxLINE proof and the program
enforces it on-chain. `txoracle_program` is checked against the known devnet id.

### On-chain status: TRUSTLESS PATH VERIFIED
The program is deployed on devnet and the **trustless settlement is executed and
verified with a real match** (USA v Belgium — tx links in the
[README](README.md#-trustless-settlement--verified-on-devnet-with-a-real-match)):
a keeper with **no authority** settled the market through a **CPI into Txoracle
`validate_stat`** against the anchored daily-roots PDA, and a **tampered stat
value made the CPI fail and the settlement revert** (the custom check gate the
brief asks for). Confirmed integration facts:
- Daily roots PDA: `["daily_scores_roots", epochDay as u16 LE]` (accounts exist
  per day on devnet, ~9.2KB each).
- REST `stat-validation` → `validate_stat` arg mapping is 1:1 as documented
  below; hashes are 32-byte arrays; `ts` is the proof's millisecond timestamp.
- The keeper builds the instruction client-side (`devnet-trustless.ts`) and our
  `settle_market` forwards it via `remaining_accounts` + raw ix data.

The running web app still settles **off-chain by default**
(`SETTLEMENT_MODE=off_chain`) for demo smoothness; receipts label the path used
(`proofSource`, `rootAnchored`).

### `validate_stat` — the trustless CPI target (from the on-chain Txoracle IDL)
Fetched from devnet (`anchor idl fetch 6pW64g…`), saved at
`program/idl/txoracle.devnet.json`. Exact signature:

```
validate_stat(
  ts: i64,
  fixture_summary:  ScoresBatchSummary { fixture_id: i64, update_stats: {update_count:i32,min_timestamp:i64,max_timestamp:i64}, events_sub_tree_root: [u8;32] },
  fixture_proof:    Vec<ProofNode { hash: [u8;32], is_right_sibling: bool }>,
  main_tree_proof:  Vec<ProofNode>,
  predicate:        TraderPredicate { threshold: i32, comparison: GreaterThan|LessThan|EqualTo },
  stat_a:           StatTerm { stat_to_prove: ScoreStat{key:u32,value:i32,period:i32}, event_stat_root:[u8;32], stat_proof: Vec<ProofNode> },
  stat_b:           Option<StatTerm>,
  op:               Option<Add|Subtract>,
)   // account: daily_scores_merkle_roots (PDA)
```

The REST `/api/scores/stat-validation` payload maps directly onto these args:
`statToProve → stat_a.stat_to_prove`, `eventStatRoot → stat_a.event_stat_root`,
`statProof → stat_a.stat_proof`, `summary → fixture_summary`,
`subTreeProof → fixture_proof`, `mainTreeProof → main_tree_proof`,
`statToProve2/statProof2 → stat_b`. So `settle_market`'s keeper builds the
instruction data from the exact proof the app already fetches; the only piece to
confirm with TxLINE is the `daily_scores_merkle_roots` PDA seed for the fixture's
epoch day.

## 9. Live micro-markets (event-driven)

Beyond the fixed slate, **micro-markets open dynamically from the live event
stream and lock the instant the situation resolves** — e.g. a `penalty` event
spawns *"Will this penalty be scored?"* (Yes/No), which locks on the very event
that resolves the spot-kick. Four trigger rules ship (`lib/liveEngine.ts`):
`penalty_scored`, `corner_to_goal` (45s window), `danger_to_shot` (30s window,
from `high_danger_possession`), and `var_overturn` — all built on the **real
TxLINE action vocabulary** confirmed against the live feed.

### The fairness guarantee is structural, not timing-based
All events funnel into `store.ingestEvent(ev)` (`lib/store.ts`), a **synchronous
5-phase reducer**: ⓪ per-fixture `Seq` dedupe → ① apply aggregates (fixed-slate
sweep skips micros) → ② **LOCK** every open micro whose resolver arrived →
③ settle the just-locked micros from the event vs. their open-time baseline →
④ open new micros → ⑤ single `bump()`. Because `buy()`/`sell()` are synchronous
(no `await` between the `isTradable` check and the mutation) and Node runs one
event loop, **no trade can interleave between "outcome revealed" and "market
locked"** — a post-lock trade is rejected 409, guaranteed. Locks are defined on
feed events and match-clock deltas (never wall-clock), a deadline sweep
settles quiet windows NO (it can only lock, never re-open), and out-of-window
goals resolve NO. Proven by `npm run test:micro` (19 assertions, including
post-lock-buy-throws and Seq-replay dedupe). Boundary: this holds for a single
Node process — horizontal scaling would need a shared sequencer.

Both replay (seed timeline) and live SSE frames normalize into the same
`MatchEvent` shape, so the demo and the live feed exercise the identical path.
Micro settlements are event-resolved (`verified_offchain`); the corresponding
TxLINE stat proof can reconcile them out-of-band.

### Live SSE pump (real matches)
In live mode the store opens **one global stream** over `GET /api/scores/stream`
(`LiveTxlineSource.streamEvents`): an incremental SSE parser (`SseParser`,
survives frames split across chunks), `Last-Event-ID` resume, reconnect with
backoff, and JWT refresh on 401 — note `cache: "no-store"` is required or
Next.js's patched fetch buffers the never-ending body. Frames for tracked
fixtures normalize through `normalizeLiveFrame` (home/away mapping via each
frame's `Participant1IsHome`, cached per fixture) into `ingestEvent`. The 30s
snapshot poll remains as a fallback reconciler and deadline-sweeper, and skips
any snapshot staler than the stream watermark so it can never roll state back.
**Verified against a real live match** (Belgium–Senegal): a real
`high_danger_possession` frame minted the micro and the real shot frame seconds
later locked+settled it YES. `npm run test:stream` (17 assertions) covers the
parser, the home/away swap, and the full pipe using verbatim captured frames.

## 10. Demo & replay

The Replay Vault contains four versioned **captured TxLINE historical logs**.
Each cassette preserves its fixture ID, normalized records, capture timestamp,
final sequence, and raw-stream SHA-256. Starting one creates a private
`replay:<sessionId>` namespace and cannot stop, clear, or replace the live
runtime. Playback supports pause, step, reset, 1×/2×/4×/8×, and typed forward
checkpoints for the Mexico–England recording story. Backward checkpoint jumps
are rejected until reset so trades, positions, revisions, and graph lineage are
never silently rewound.

`timelineProjection.ts` removes raw connection/status noise, keeps the frame
with the actual stat change, groups repeated VAR/card frames, maps the captured
home/away relationship, and renders finality as `FT / PROOF READY`. Synthetic
seed replay remains a separately labeled local fallback and is never presented
as live or captured history.

## 11. Known limitations & feedback
See **[RISKS.md](RISKS.md)**.
