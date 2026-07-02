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

### ✅ Verified on-chain lifecycle (devnet)
`program/scripts/devnet-demo.ts` runs the full settlement lifecycle against the
deployed program with real transactions (`cd program && npx tsx scripts/devnet-demo.ts`):

| Step | Tx |
|---|---|
| `initialize_market` | [`44xxGz…GNmbi`](https://explorer.solana.com/tx/44xxGzYT28tL6XVQ2Q8KdHe957D3x5td6qbtQUwU66phYU6ZZ5MJvTSCDD8TZmgNRqPbWXmmjetWZqeMMghGNmbi?cluster=devnet) |
| `deposit` (100 mUSDC → escrow) | [`25UbUf…VpC8s`](https://explorer.solana.com/tx/25UbUfPQMhoP5cMaRbcBdZseMLmVtLZocMA5P3u6hUoimzyjHbfrofuMCYii1DSHRXgVvgR7Rg3peL8CEtgVpC8s?cluster=devnet) |
| `settle_market` | [`2jaw4w…ZxJAb`](https://explorer.solana.com/tx/2jaw4wfMrNcuWpp41bhU7Go44xRf56aVfADRpfpQiKTWN9oBqRAVTZDpQe9BNouS3rhU6xetubunboLfSGrZxJAb?cluster=devnet) |
| `claim` | [`5hee2a…JcoVG`](https://explorer.solana.com/tx/5hee2aRDq7sCQpSoAXSuV6tDBEyCeCRgSzJUTT2GDQQHPJ1ezCU4DfTqTg1uBgBzho14fxbtJaoxcFDKfkkJcoVG?cluster=devnet) |

This run used the authority settlement path; the **trustless `validate_stat` CPI**
signature is fully reverse-engineered from the Txoracle on-chain IDL and documented
in [TECHNICAL.md](TECHNICAL.md#8-solana-program) (the IDL is saved at
[`program/idl/txoracle.devnet.json`](program/idl/txoracle.devnet.json)).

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
