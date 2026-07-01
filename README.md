# 🏁 Final Whistle Markets

**World Cup prediction markets where every payout is backed by a verifiable TxLINE proof receipt — settled on Solana.**

> No black-box settlement. Every market resolves from a verifiable TxLINE match stat, and every resolved market produces a proof receipt that users and judges can inspect.

Built for the **TxODDS — Prediction Markets and Settlement** track.

---

## What it is

Final Whistle Markets is a full prediction-market app for the FIFA World Cup:

- **Markets are created from TxLINE fixtures** (match result, total goals, both teams to score, team totals, corners).
- **Live match state comes from the TxLINE score feed** (replayed from a captured, TxLINE-shaped log so the demo never depends on a live match).
- **Settlement is proof-backed**: when a match goes final, anyone (a keeper) fetches the TxLINE three-stage Merkle score proof, the app verifies it, computes the outcome from the market's canonical predicate, and unlocks parimutuel payouts.
- **Every settled market gets a receipt** showing the predicate, the final stats, the proof endpoint, the three Merkle stages, and the daily batch root.

The settlement engine has two paths, both wired and **honestly labeled in the UI/receipt**:

| Mode | What happens | Default |
|------|--------------|---------|
| **Off-chain verify** | App fetches the TxLINE proof and verifies the three-stage Merkle chain off-chain, then settles app escrow. | ✅ running default |
| **On-chain CPI** | The `final_whistle_markets` Anchor program CPIs into TxLINE's `validateStat` instruction; if the proof is invalid the transaction reverts and the market cannot settle falsely. | opt-in (`SETTLEMENT_MODE=on_chain`) |

---

## Quick start

```bash
# from this folder
npm install
npm run dev            # http://localhost:3000
```

That's it — the app runs fully in **replay mode** with seeded World Cup fixtures, **no API key or wallet required**.

Other scripts:

```bash
npm run test:predicate # deterministic acceptance tests (predicate + Merkle + payouts)
npm run seed:replay    # print seeded fixtures and their final outcomes
npm run build          # production build
npm start              # run the production server
```

### Try the full loop in 90 seconds
1. Open the app → pick **Brazil vs Argentina**.
2. Click **Connect wallet** (uses Phantom if installed, else mints a demo wallet).
3. Back an outcome (e.g. *Brazil win*) with mock USDC.
4. In the **⏱ Demo replay** bar, press **▶ Play match** (bump speed to 4× / 8×). Watch goals stream in and markets lock at kickoff.
5. At full time, go to **Keeper** (or the market's **Settle** button) → **Fetch proof & settle**.
6. Open the **proof receipt** → see the three verified Merkle stages and the resolved outcome.
7. Back on the market, **Claim** your winnings.

---

## Architecture (one screen)

```
TxLINE  ──►  TxlineSource (lib/txline)  ──►  Store (lib/store.ts)  ──►  /api/*  ──►  React UI
 feed         ├─ ReplayTxlineSource           ├─ markets / positions        SSE: /api/stream
 + proofs     └─ LiveTxlineSource             ├─ replay engine (ticker)
                                              ├─ predicate engine (lib/predicate.ts)
                                              ├─ Merkle verify (lib/merkle.ts)
                                              └─ parimutuel payouts (lib/payout.ts)

Solana (optional on-chain mode):
 program/  final_whistle_markets  ──CPI──►  TxLINE Txoracle.validateStat  (devnet 6pW64g…)
   init_market · deposit · settle_market · claim
```

- **Frontend + backend** are one Next.js (App Router) app. API route handlers are the `market-api`; a server-side ticker is the `replay-runner`/`ingestor`; the in-memory store is the normalization layer.
- **The TxLINE seam** (`lib/txline/source.ts`) has one interface and two implementations, so the entire settlement path is identical whether data is replayed or live. Flip with `TXLINE_SOURCE=live`.
- Full detail in **[TECHNICAL.md](TECHNICAL.md)**.

### Surfaces
- `/` — **Fixture lobby** (status, scores, market counts)
- `/matches/[fixtureId]` — **Match & markets** (entry, live TxLINE timeline, replay controls)
- `/keeper` — **Permissionless settlement queue** (predicate + stat values + settle)
- `/receipts` and `/receipts/[marketId]` — **Proof receipts**

---

## Going live with TxLINE

The app ships replay-first (demo-safe). To point it at the real feed:

```bash
cp .env.example .env
# set:
TXLINE_SOURCE=live
TXLINE_API_TOKEN=<your World Cup free-tier API token>
# optional: TXLINE_COMPETITION_ID, TXLINE_BASE_URL
```

The live client implements the documented auth flow (`POST /auth/guest/start` → JWT, then `Authorization: Bearer` + `X-Api-Token`) and the fixtures / scores-stream / stat-validation endpoints. See **[TXLINE_ENDPOINTS.md](TXLINE_ENDPOINTS.md)**.

---

## On-chain program (Solana / Anchor)

Source in [`program/`](program/). Program id `8wb9GJyG8SCJD3ScUpaXvf3pinwcU2dJPYLn4VuzHHKQ`.

```bash
cd program
anchor build
anchor deploy --provider.cluster devnet
```

> ⚠️ The directory name of this checkout contains a space, which the Solana SBF
> toolchain rejects. Build the `program/` folder from a path without spaces
> (e.g. `cp -r program ~/fwm-program && cd ~/fwm-program && anchor build`).

Instructions: `initialize_market`, `deposit`, `settle_market` (CPI → `validateStat`), `claim`. See **[TECHNICAL.md](TECHNICAL.md#solana-program)**.

---

## Deploy the web app

`next.config.mjs` uses `output: "standalone"`, so any Node host works (Render, Railway, Fly, a VM). The app needs a **single long-lived Node process** (the replay engine + in-memory store live in-process), so prefer a container/VM over per-request serverless.

```bash
npm run build && npm start   # serves the standalone server
```

---

## Docs
- **[TECHNICAL.md](TECHNICAL.md)** — architecture, data flow, predicate model, settlement flow, on-chain status.
- **[TXLINE_ENDPOINTS.md](TXLINE_ENDPOINTS.md)** — exact endpoints, auth, proof shape, stat-key encoding.
- **[DEMO_SCRIPT.md](DEMO_SCRIPT.md)** — the < 5 min video flow.
- **[RISKS.md](RISKS.md)** — compliance, fallback modes, known limitations, TxLINE feedback.

---

## Compliance

Demo only. **Not real-money wagering.** Mock/devnet collateral only. The internal TxLINE credit token is never used for staking or transfers; collateral is a generic devnet SPL ("mock USDC").
