# Demo video script (≤ 5 minutes)

**Thesis:** Final Whistle is a *high-frequency sports exchange* — a Living Market Graph
where TxLINE events spawn, reprice, and stream-settle tradable nodes. Atomic action =
**Trade** (buy *and* sell mid-play), not “predict and hope.”

## Before recording
```bash
cp .env.example .env.local
# Recommended for the settlement beat:
#   TXLINE_SOURCE=live
#   TXLINE_API_TOKEN=…
#   TXLINE_COMPETITION_ID=72
# Optional wow beat (real Solana CPI from Keeper):
#   SETTLEMENT_MODE=on_chain
#   SOLANA_KEEPER_SECRET=[…json bytes…]
#   NEXT_PUBLIC_MOCK_USDC_MINT=DT1pBp2vregQ7BADTHMqaED1J3wSaEfQHMUVtcu6CkNb
npm install && npm run dev
```
- Confirm nav shows **TxLINE · Live** (or Replay for deterministic graph choreography).
- Use Connect wallet (demo 5,000 mUSDC).
- Pick a **Finished** match for the proof/CPI beat; use `?admin=1` on Brazil vs Argentina
  (`/matches/17588227?admin=1`) for the living-graph beat.

## Runsheet

**0:00 — Problem (20s).** “Static prediction markets treat football as one final score.
TxLINE streams every event — goals, corners, cards, VAR. Final Whistle turns that stream
into a living market graph: nodes spawn, prices jump, funds unlock on proofs.”

**0:20 — Lobby (25s).** Show `/`. Exchange framing: volume, live nodes, TxLINE chip.
Open a live or upcoming fixture → **Living Market Graph**.

**0:45 — Trade beat (70s).** Select **Match result**. Buy the underdog or favorite.
Narrate: “I’m not betting who wins — I’m trading the probability.”
When a goal fires (admin replay or live): show the **volatility tape**
(`Goal @ 67' → Brazil win 58¢→81¢`) and **Sell** for mid-match P&L. Point at unrealized P&L
in the header.

**1:55 — Streaming settle (50s).** Show a **corner / penalty / next-goal** node slam open,
traders pile in, window locks, card stamps settled — “streaming settlement — paid every
few minutes, not only at full time.”

**2:45 — Proof + keeper (70s).** Finished match → **Keeper** → Settle from TxLINE proof.
Open **proof receipt**: Merkle path, anchored root, explorer link if `on_chain`.
Say out loud: “LMSR trades the mock ledger for UX speed; the same keeper path CPIs into
Txoracle `validate_stat` when SETTLEMENT_MODE=on_chain — dual-rail, honestly labeled.”

**3:55 — Close (20s).** “TxLINE isn’t just a final-score oracle — it’s the clock of a
living exchange.”

## Optional deterministic graph choreography
`/matches/17588227?admin=1` → Rewind → Play 2×:
- Goals spawn **WHO SCORES NEXT?** and reprice Result
- Corner → corner-to-goal + **NEXT CORNER**
- Penalty window → lock on conversion
- Red card → **RED CARD reaction** node
- Volatility tape fills with event-keyed jumps

## Notes
- Free-tier TxLINE access ends **2026-07-19**.
- Consumer gamification (Whistleboard / Squads / Match Pass) is demoted from the critical path —
  this track is Trade + Settlement, not Play.
