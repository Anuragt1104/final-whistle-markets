# Final Whistle Markets

**High-frequency sports exchange for the World Cup — a Living Market Graph powered by TxLINE.**

> Not a Polymarket clone. Not a sportsbook. Traders buy *and* sell implied probabilities as the match unfolds; event nodes spawn and stream-settle; keepers unlock escrow via trustless CPI into Txoracle `validate_stat`.

Built for the **TxODDS — Prediction Markets and Settlement** track.

**Live app:** [web-production-90a993.up.railway.app](https://web-production-90a993.up.railway.app) · **Repo:** [github.com/Anuragt1104/final-whistle-markets](https://github.com/Anuragt1104/final-whistle-markets)

> Canonical host is **Railway** (single long-lived Node replica + Postgres exchange repository). The prior Vercel URL is retired because this product needs a durable exchange and a long-lived TxLINE/SSE runtime.

---

## What it is

A **Living Market Graph** exchange:

- **Trade, don’t just predict** — LMSR AMM with buy *and* sell mid-match. Exit for P&L when the volatility tape jumps on a TxLINE goal/card/VAR.
- **Event-reactive markets** — penalties, corners, VAR, next-goal / next-corner chains, red-card reaction nodes. The graph restructures live from the SSE stream.
- **Streaming settlement** — micro-nodes lock and pay as soon as the resolving event lands (same-turn lock-before-settle; sniping is structurally impossible).
- **Proof-backed meso settlement** — keeper fetches TxLINE three-stage Merkle proofs, resolves canonical predicates, writes inspectable receipts.
- **Dual-rail Solana CPI** — `SETTLEMENT_MODE=on_chain` has the Keeper API submit `settle_market` with a real `validate_stat` CPI. LMSR trades stay on the mock ledger for UX speed; the receipt carries the explorer tx when CPI succeeds. Honest labeling beats fake “everything on-chain.”

Fixed templates per fixture: **match result, over 2.5, BTTS, team 2+, corners, first to score** (+ custom props).

### Two settlement paths (honestly labeled)
| Mode | What happens | Default |
|------|--------------|---------|
| **Off-chain verify** | TxLINE proof → Merkle/API verify → settle LMSR ledger | ✅ default |
| **On-chain CPI** | Same proof → Keeper builds `validate_ix_data` → `settle_market` CPI into Txoracle | opt-in (`SETTLEMENT_MODE=on_chain` + `SOLANA_KEEPER_SECRET`) |

---

## Quick start

```bash
npm install
npm run dev            # http://localhost:3000
```

Runs out of the box in **replay mode** (seeded fixtures, no key needed). For **real World Cup data**:

```bash
cp .env.example .env.local
# TXLINE_SOURCE=live
# TXLINE_API_TOKEN=<token>
# TXLINE_COMPETITION_ID=72
```

```bash
npm run test:predicate
npm run test:micro
npm run build && npm start
```

### Try it in ~90 seconds
1. Connect wallet (5,000 mUSDC demo).
2. Open a match → **Living Market Graph** → tap Match result → **Buy**, then **Sell**.
3. In **Jump to moment**, advance through goal → VAR → red card → penalty → final.
4. Settle Match Result → open the **Settlement Proof Theater** → tamper +3 → switch to separately labeled recorded devnet CPI evidence.

---

## Architecture (one screen)

```
TxLINE ──► Live runtime ──────────────► normalizer + curator + causal graph
                │                                      │
captured logs ──► private replay:<sessionId>            ▼
                                               Postgres exchange repository
                                                        │
                                      scoped SSE ◄──────┼──────► proof receipt
                                                        └──────► recorded Solana CPI evidence
```

### Surfaces
- `/` — cinematic product landing page and judge-ready value proposition
- `/exchange` — broadcast channel selector + featured exchange + four-match Replay Vault
- `/demo` — credential-free TxLINE cassette selection hub
- `/matches/[id]` — **Living Market Graph** + event rail + fixed trade dock + trust rail
- `/analytics` — exchange pulse
- `/portfolio` — cash, positions, unrealized P&L, redeem
- `/keeper` — permissionless settlement queue
- `/receipts`, `/verify` — proof receipts + Merkle lab

Demo script: **[DEMO_SCRIPT.md](DEMO_SCRIPT.md)** · Deep dive: **[TECHNICAL.md](TECHNICAL.md)** · Endpoints: **[TXLINE_ENDPOINTS.md](TXLINE_ENDPOINTS.md)**

Replay controls are public for the four captured historical fixtures and use the same `ingestEvent` path as live data. Synthetic replay remains a labeled offline fallback.

---

## Submission notes (Superteam Earn)

- **Core idea:** Living Market Graph — TxLINE event stream as the clock of an HFT sports exchange.
- **TxLINE used:** guest auth, fixtures snapshot, scores snapshot, scores SSE stream, stat-validation proofs.
- **Feedback:** real-time SSE + Merkle proofs are the differentiator; free-tier cutoff and intermittent live quiet periods make a strong replay/admin path essential for judges.

---

## On-chain program (Solana / Anchor)

Source in [`program/`](program/). Archived transactions retain the legacy
`Market` instructions. New settlement uses `initialize_verified_market`,
`deposit_verified`, `settle_verified_market`, and `claim_verified`: immutable
per-outcome rules select the Txoracle predicate internally, so a keeper cannot
pair a valid proof with an arbitrary winner.

### 🟢 Live on devnet
| | Address |
|---|---|
| **Program** | [`8wb9GJyG8SCJD3ScUpaXvf3pinwcU2dJPYLn4VuzHHKQ`](https://explorer.solana.com/address/8wb9GJyG8SCJD3ScUpaXvf3pinwcU2dJPYLn4VuzHHKQ?cluster=devnet) |
| ProgramData | `46xmvb4RTMycq52vRKudH5oBrdk7mZQLzUZT943dZ5JB` |
| Upgrade authority | `9FD7Eu9X7yykGXR4XTs7nucGoT19mT8sqASiZu85yCph` |
| **Mock-USDC mint** (6 dp) | [`DT1pBp2vregQ7BADTHMqaED1J3wSaEfQHMUVtcu6CkNb`](https://explorer.solana.com/address/DT1pBp2vregQ7BADTHMqaED1J3wSaEfQHMUVtcu6CkNb?cluster=devnet) |
| TxLINE Txoracle (CPI target) | `6pW64gN1s2uqjHkn1unFeEjAwJkPGHoppGvS715wyP2J` |

### ✅ TRUSTLESS settlement — verified on devnet with a REAL match
`program/scripts/devnet-trustless.ts` runs the track's core ask end to end with
**real TxLINE data** (USA v Belgium, World Cup): escrow → tamper check → a
**non-authority keeper** settles via a **CPI into TxLINE `validate_stat`**
against the anchored daily-roots PDA → winner claims.

| Step | Tx |
|---|---|
| `initialize_market` | [`2e4NEw…V9LtE`](https://explorer.solana.com/tx/2e4NEwQAUxtvGyzHLmqJQH5ALVgK7JXyMaAaJies1kNTMxvFF7MScSnoZ7zx4G452GffZa4LvAwShJJkNMTV9LtE?cluster=devnet) |
| `deposit` (100 mUSDC → escrow) | [`2eYRCW…EjxXZ`](https://explorer.solana.com/tx/2eYRCWoWbpxbsYqBpGA4yNh6ri7UN4CN9dCDWCiQVvR8M3H9uppCGTtVQ4xkmoRnjTb6kzCRfLuRLG8tSLfEjxXZ?cluster=devnet) |
| **Check gate**: tampered proof (goals value+3) | ❌ CPI failed → settlement **reverted** (as designed) |
| `settle_market` — **trustless `validate_stat` CPI**, keeper ≠ authority | [`3QfZDT…247B8`](https://explorer.solana.com/tx/3QfZDThx3AXpiaE9YvhmQ56PBciWhPBHNunBY9Pp9DUNsK4TFzWQNJ2vcZ2zCd5tAX2tYphTneEETuk8TSE247B8?cluster=devnet) |
| `claim` (escrow released by the proof) | [`45NZo5…t1FY2X`](https://explorer.solana.com/tx/45NZo5kkgGL7qG2mXGSjC27mGTDguY8Uu6Ed1TzeukRLsMzZrUUtFBvTfZxQwjuogWX9KVyRrSNcTzqAcGt1FY2X?cluster=devnet) |

A standalone direct call is also verified —
[`validate_stat` with a real proof](https://explorer.solana.com/tx/3jUMCZsWbLKByVuJpHqSqZBshCUyvsRU5JfNn4WnMVzSogW4fYrDfHjzWLSQ7X3qq753CJfRdxcmDeSw61h8nupZ?cluster=devnet)
(`program/scripts/devnet-validate.ts`). Key integration facts (confirmed on
devnet): roots PDA = `["daily_scores_roots", epochDay(u16 LE)]`; the REST
`stat-validation` payload maps 1:1 onto the `validate_stat` args (see
[TECHNICAL.md §8](TECHNICAL.md#8-solana-program); on-chain IDL saved at
[`program/idl/txoracle.devnet.json`](program/idl/txoracle.devnet.json)).
An authority-fallback lifecycle demo also exists (`devnet-demo.ts`).

### Build & (re)deploy
```bash
# The SBF toolchain rejects spaces in the path, so build/deploy from a clean dir:
cp -r program ~/fwm-program && cd ~/fwm-program
anchor build
solana program deploy target/deploy/final_whistle_markets.so \
  --program-id target/deploy/final_whistle_markets-keypair.json --url devnet
```

---

## Deploy the web app

`next.config.mjs` uses `output: "standalone"`. Railway is the canonical host and
`railway.toml` pins one long-lived replica with `/api/health` as its shallow
readiness check. Detailed database, TxLINE stream, ingestion-lag, browser-SSE,
cassette, and settlement status lives at `/api/status`.

```bash
npm run build && npm start
```

---

## Docs
- **[TECHNICAL.md](TECHNICAL.md)** — architecture, AMM, live integration, settlement, on-chain.
- **[TXLINE_ENDPOINTS.md](TXLINE_ENDPOINTS.md)** — exact endpoints, auth, proof shape, stat-key encoding (confirmed against the live feed).
- **[DEMO_SCRIPT.md](DEMO_SCRIPT.md)** — the < 5 min video flow.
- **[SUBMISSION.md](SUBMISSION.md)** — pitch, deployed links, architecture, feedback, and honest boundaries.
- **[RISKS.md](RISKS.md)** — compliance, fallback modes, limitations, TxLINE feedback.

---

## Compliance

Demo only. **Not real-money wagering.** Mock/devnet collateral only. The internal TxLINE credit token is never used for staking or transfers; collateral is a generic devnet SPL ("mock USDC").
