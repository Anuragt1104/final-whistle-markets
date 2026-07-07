# 🏁 Final Whistle Markets

**Trade the World Cup on a live exchange where every payout is backed by a verifiable TxLINE proof — settled on Solana.**

> No black-box settlement. Prices move live like Polymarket/Kalshi, and every resolved market produces a proof receipt users and judges can inspect.

Built for the **TxODDS — Prediction Markets and Settlement** track.

**🌐 Live app:** [final-whistle-markets.vercel.app](https://final-whistle-markets.vercel.app) — running on real TxLINE World Cup data (all fixtures, live scores, proof-settled markets).

---

## What it is

A prediction **exchange** for the FIFA World Cup:

- **Real World Cup data from TxLINE** — fixtures, live scores, and settlement proofs. The app pulls the real schedule (competition `72`), categorizes every match as **Upcoming / Live / Finished**, and updates in-play scores on a poll.
- **Live AMM pricing (Polymarket/Kalshi-style)** — each outcome trades as a ¢ price that moves as people buy/sell. Backed by an **LMSR** market maker (`lib/amm.ts`): prices always sum to 100%, the book is always liquid, and shares redeem at **1 mock-USDC** if the outcome wins.
- **Proof-backed settlement** — when a match is final, anyone (a keeper) settles it: the app fetches the TxLINE three-stage Merkle score proof, resolves the outcome from the market's canonical predicate, and unlocks redemptions. Every settlement writes a **receipt** showing the proof path and the on-chain-anchored root.
- **Wallet, balances, P&L** — connect a wallet (or use the built-in demo wallet), get mock-USDC, trade, and track a real portfolio.

Five market templates per fixture: **match result, over 2.5 goals, both teams to score, team 2+ goals, over 10.5 corners.**

**⚡ Live micro-markets** — markets also open *dynamically from the match action* and lock the instant the play resolves: a `penalty` event spawns *"Will this penalty be scored?"*, a `corner` spawns *"Goal within 45s?"*, a dangerous attack spawns *"Shot from this attack?"*, a VAR check spawns *"Will the decision change?"*. In live mode they mint in real time from the TxLINE SSE stream (`/api/scores/stream`) — **verified during a real World Cup match** (a live `high_danger_possession` frame opened the market; the real shot seconds later settled it). Trading after the outcome is known is **structurally impossible**: every event runs through a synchronous lock-before-settle reducer on the server, so a post-lock trade is rejected in the same JS turn the resolving event lands ([TECHNICAL.md §9](TECHNICAL.md#9-live-micro-markets-event-driven), proven by `npm run test:micro` + `npm run test:stream`).

### Why fans open it — and the business path
The second-screen moment is the product: when the referee points to the spot,
90 seconds of pure attention exist that no sportsbook currently monetizes well.
Final Whistle bottles exactly that window — a one-tap call that locks with the
kick. The engine is deliberately picky (penalties, dangerous free kicks,
corners, box pressure, VAR — never throw-ins), so every card that appears is
worth interrupting a fan for. Viable paths on top of the working build:
**(1)** an AMM spread/fee on volume (the LMSR maker already prices every trade);
**(2)** freemium — free coins to play, paid top-ups and season passes;
**(3)** B2B: license the *Moments engine* (feed → trigger → lock → proof-settled
payout) to broadcasters and sportsbooks as a white-label overlay, with
sponsor-branded moments; **(4)** the aggregated one-tap flow is a live fan-
sentiment feed with licensing value of its own.

### Two settlement paths (both wired, honestly labeled)
| Mode | What happens | Default |
|------|--------------|---------|
| **Off-chain verify** | App fetches the authenticated TxLINE proof (anchored on-chain by Txoracle) and settles app-side escrow. | ✅ running default |
| **On-chain CPI** | The deployed `final_whistle_markets` Anchor program CPIs into TxLINE's `validateStat`; a bad proof reverts the tx. | opt-in (`SETTLEMENT_MODE=on_chain`) |

---

## Quick start

```bash
npm install
npm run dev            # http://localhost:3000
```

Runs out of the box in **replay mode** (seeded fixtures, no key needed). To use **real World Cup data**, add a TxLINE World Cup free-tier API token:

```bash
cp .env.example .env.local
# set in .env.local:
TXLINE_SOURCE=live
TXLINE_API_TOKEN=<your X-Api-Token>
TXLINE_COMPETITION_ID=72
```

Other scripts:
```bash
npm run test:predicate # 44 deterministic tests: predicate + Merkle + AMM
npm run build && npm start
```

### Try it in ~90 seconds
1. Open the app, hit **Connect wallet** (Phantom, or an auto-generated demo wallet with 5,000 mUSDC).
2. Pick an **Upcoming** match → a market (e.g. *Match result*).
3. Select an outcome — a Polymarket-style ticket shows the ¢ price, a live quote (shares + payout-if-win), and quick-buy chips. **Buy** and watch the price move.
4. Check **Portfolio** for balance, positions, and P&L.
5. On a **Finished** match, open a market → **Settle from TxLINE proof**, then open the **proof receipt** to see the resolved stat and the on-chain-anchored root.

---

## Architecture (one screen)

```
TxLINE ──► TxlineSource (lib/txline) ──► Store (lib/store.ts) ──► /api/* ──► React UI
 real feed  ├─ LiveTxlineSource            ├─ fixtures / markets / holdings   SSE: /api/stream
 + proofs   └─ ReplayTxlineSource          ├─ LMSR AMM (lib/amm.ts): buy/sell/price
                                           ├─ wallet balances + P&L
                                           ├─ predicate engine (lib/predicate.ts)
                                           └─ settlement: TxLINE proof → resolve → redeem

Solana (optional on-chain mode):
 program/ final_whistle_markets ──CPI──► TxLINE Txoracle.validateStat  (devnet 6pW64g…)
```

Frontend + backend are one Next.js (App Router) app. Route handlers are the `market-api`; the store (a `globalThis` singleton) is the live normalization layer; a 30s poller refreshes in-play scores. Full detail in **[TECHNICAL.md](TECHNICAL.md)**.

### Surfaces
- `/` — **exchange lobby** (Upcoming / Live / Finished tabs, ¢ prices, volume, sparklines)
- `/matches/[id]` — **trade** a fixture's markets (buy/sell, live quotes, timeline)
- `/portfolio` — **balance, positions, P&L, redeem**
- `/keeper` — **permissionless settlement** queue
- `/receipts` · `/receipts/[id]` — **proof receipts**

(Replay controls are admin-only at `?admin=1` — the product itself has no demo replay.)

---

## On-chain program (Solana / Anchor)

Source in [`program/`](program/). Instructions: `initialize_market`, `deposit`,
`settle_market` (CPI → TxLINE `validateStat`), `claim`.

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

`next.config.mjs` uses `output: "standalone"`. The app needs a **single long-lived Node process** (the store + score poller live in-process), so prefer a container/VM (Render, Railway, Fly) over per-request serverless. Set `TXLINE_*` env vars in the host.

```bash
npm run build && npm start
```

---

## Docs
- **[TECHNICAL.md](TECHNICAL.md)** — architecture, AMM, live integration, settlement, on-chain.
- **[TXLINE_ENDPOINTS.md](TXLINE_ENDPOINTS.md)** — exact endpoints, auth, proof shape, stat-key encoding (confirmed against the live feed).
- **[DEMO_SCRIPT.md](DEMO_SCRIPT.md)** — the < 5 min video flow.
- **[RISKS.md](RISKS.md)** — compliance, fallback modes, limitations, TxLINE feedback.

---

## Compliance

Demo only. **Not real-money wagering.** Mock/devnet collateral only. The internal TxLINE credit token is never used for staking or transfers; collateral is a generic devnet SPL ("mock USDC").
