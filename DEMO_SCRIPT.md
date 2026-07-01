# Demo video script (≤ 5 minutes)

Goal: show the problem, the product, that TxLINE powers it, and the proof-backed
settlement moment. Record in **replay mode** (default) so nothing depends on a
live match.

## Before recording
```bash
npm install && npm run dev      # http://localhost:3000
```
- Reset demo data if needed: on the match page demo bar press **Rewind**, or
  `POST /api/admin/replay {"action":"reset"}`.
- Confirm the **TxLINE · Replay** chip shows in the nav (green dot = SSE live).
- Have Phantom on devnet, or just use the built-in demo wallet.

## Runsheet

**0:00 — Problem (20s).**
"Prediction markets ask you to trust the house on settlement. Final Whistle
Markets makes settlement verifiable: every World Cup payout is backed by a
TxLINE score proof you can inspect."

**0:20 — Lobby (25s).**
Show `/`. Point out fixtures, statuses, the "Data: TxLINE" and "Settlement"
chips. Note markets are auto-created per fixture from TxLINE.

**0:45 — Enter a position (40s).**
Open **Brazil vs Argentina**. Connect wallet. On **Match result**, back
*Brazil win* with 75 mUSDC. Show the implied probability and pool update live.
Briefly show a couple of other markets (Over 2.5, BTTS, corners).

**1:25 — Live TxLINE feed via replay (50s).**
In the **⏱ Demo replay** bar, set speed 4×, press **Play match**. Narrate as the
TxLINE event feed streams goals; markets flip to **Locked** at kickoff; the
scoreline climbs to 3–2. Call out: "this is the TxLINE score stream — replayed
so the demo is deterministic; flip one env var for the live feed."

**2:15 — Settlement & proof (70s) — the key moment.**
Go to **Keeper**. Show the queue: each market's canonical predicate and the
**stat keys with their final values** pulled from TxLINE. Click **Fetch proof &
settle** on Match result.
Open the **proof receipt**. Walk through:
- resolved outcome (Brazil win),
- the **three verified Merkle stages** (stat → event → daily root),
- `statKey 1 = 3`, `statKey 2 = 2`,
- the proof endpoint and daily batch root,
- the honest label: replay root is app-generated; in live mode it's the Txoracle
  on-chain root and `validateStat` is the authority.

**3:25 — Claim (25s).**
Back on the market, **Claim** the winning position; show payout (parimutuel:
75 → ~166 mUSDC) and the settlement/claim tx references.

**3:50 — On-chain story (45s).**
Show `program/programs/final_whistle_markets/src/lib.rs` `settle_market`: it CPIs
into TxLINE `validateStat`; a bad proof reverts the tx. Mention `anchor build`
produces the deployable `.so` and the off-chain path is the labeled fallback.

**4:35 — Close (15s).**
"TxLINE for fixtures, live state, and settlement proofs. Every market resolves
from a verifiable stat, and every receipt proves exactly why payouts unlocked."

## Demo fixture cheat-sheet (final scores)
| Fixture | Score | result | O2.5 | BTTS | home 2+ | corners >10.5 |
|---|---|---|---|---|---|---|
| Brazil vs Argentina | 3–2 | home | yes | yes | yes | yes (11) |
| France vs Germany | 1–0 | home | no | no | no | yes (13) |
| Spain vs Portugal | 2–2 | draw | yes | yes | yes | yes (12) |
| USA vs Mexico | 2–1 | home | yes | yes | yes | yes (15) |
| Japan vs Croatia | 1–2 | away | yes | yes | no | no (10) |
| England vs Netherlands | 2–0 | home | no | no | yes | yes (13) |

(Generate this table any time with `npm run seed:replay`.)
