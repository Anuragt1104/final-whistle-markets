# Demo video script (≤ 5 minutes)

Goal: show the problem, the exchange UX, that **real TxLINE data** powers it, and
the **proof-backed settlement** moment.

## Before recording
```bash
cp .env.example .env.local   # set TXLINE_SOURCE=live, TXLINE_API_TOKEN=…, TXLINE_COMPETITION_ID=72
npm install && npm run dev    # http://localhost:3000
```
- Confirm the nav shows **TxLINE · Live** (green dot).
- Have Phantom on devnet, or just use the built-in demo wallet.
- Pick a decisive **Finished** match ahead of time for the settlement beat (live
  data shifts over time; a finished match is deterministic). `npm run test:predicate`
  and the lobby's Finished tab help you choose.
- Note the devnet addresses in [README](README.md#-live-on-devnet) for the on-chain beat.

## Runsheet

**0:00 — Problem (20s).** "Prediction markets make you trust the house on
settlement. Final Whistle Markets is an exchange where prices move live and every
payout is backed by a TxLINE proof you can inspect."

**0:20 — Lobby (30s).** Show `/`. Point out the **Upcoming / Live / Finished**
tabs, the **TxLINE · live** data chip, 24h volume, and that these are the **real
World Cup fixtures** (real teams, real scores on finished games). Prices are in ¢.

**0:50 — Trade an upcoming match (60s).** Open an upcoming fixture. Connect
wallet (5,000 mUSDC demo balance). On *Match result*, select a team — the
Polymarket-style ticket shows the ¢ price, a live quote (shares + payout-if-win),
and quick-buy chips. **Buy $100** and watch the price tick up and your position
appear. Show a couple of other markets (Over 2.5, BTTS, corners).

**1:50 — Portfolio (25s).** Open **Portfolio**: cash, positions value, net worth,
and live P&L. Optionally **Sell** part of a position to show it's a real exchange.

**2:15 — Settlement & proof (75s) — the key moment.** Open a **Finished** match →
a market → **Settle from TxLINE proof** (or do it from **Keeper**, which shows the
canonical predicate + the real stat values). Open the **proof receipt**:
- resolved outcome + canonical predicate,
- the proven stats (`statKey 1/2` = the real goals),
- **proof source: TxLINE live**, **batch root anchored on-chain (Txoracle)**,
- the real `/api/scores/stat-validation` endpoint,
- the honest note that the on-chain `validateStat` is the authoritative check.

**3:30 — On-chain (45s).** Show the deployed devnet program on Solana Explorer
(`8wb9…`) and `program/.../lib.rs` `settle_market` CPI-ing into `validateStat` — a
bad proof reverts the tx. Mention the mock-USDC mint + that off-chain is the
labeled fallback.

**4:15 — Close (20s).** "TxLINE powers the fixtures, the live scores, and the
settlement proofs. Prices move like a real exchange, and every receipt proves
exactly why payouts unlocked."

## Optional: full lifecycle on camera (admin replay)
To show predict → live → settle deterministically in one shot, append `?admin=1`
to a match URL to reveal the replay controls, and play a seeded match end-to-end.
This is admin-only and never appears in the product itself.

## ⚡ Moments beat (the wow moment — worth 60s of the video)
Open `/matches/17588227?admin=1` (Brazil vs Argentina seed), **Rewind**, then
**Play at 2×**. Narrate as the MOMENTS strip fills:
- 30' — **CORNER — BRAZIL** slams in (*"Goal inside 45 seconds?"*); nothing
  comes of it → the card stamps **CLEARED ✗** via the deadline sweep.
- 55' — Brazil build pressure, then a free kick: **FREE KICK — BRAZIL**
  (*"Goal inside 60 seconds?"*) — point out this only fires for DANGEROUS free
  kicks (the engine reads the possession context; routine midfield free kicks
  and throw-ins never interrupt you).
- 66' — **PENALTY — ARGENTINA** (*"Does it hit the net?"*) pops at 75¢ with a
  draining clock. **One-tap "Scores" on camera** — the price jumps as you buy.
- 67' — Messi converts: the card locks and stamps **SCORES ✓** in the same
  instant, and (say it out loud) *any tap now is rejected — the lock and the
  outcome land in the same server turn, so sniping the result is impossible.*
- 77' — **BRAZIL ARE IN** (*"Shot away inside 30 seconds?"*) → goal 20s later →
  stamps **SHOT/GOAL ✓**. Collect the penalty winnings from the card.

## Notes
- Live data changes as real matches play — record the settlement beat on a
  finished match.
- Free-tier token access ends **2026-07-19**.
