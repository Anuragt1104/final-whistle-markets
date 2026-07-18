# Demo script (< 5 min) — Final Whistle Markets

**Live:** https://web-production-90a993.up.railway.app
**Judge path:** `/demo` → trade → event graph → Keeper settle → receipt

## Story (one take)

1. **Open Judge Demo** (`/demo`) — Mexico vs England cassette (fixture `18192996`, real TxLINE historical stream).
2. **Run judge demo** — StablePrice / labeled model prior seeds match-result & over 2.5 LMSR (pricing source visible on cards).
3. **Buy & sell** — open a wallet, buy Away on match result; sell mid-stream when the graph jumps on a goal/VAR/red.
4. **Play / step** the cassette — micro nodes spawn (penalties, corners, VAR); Living Market Graph reprices.
5. **At `game_finalised` (period 100)** — markets flip settlement-ready with an observed `finalSeq`.
6. **Keeper** — settle match-result; wrong/tampered proof path rejects on-chain; correct proof writes receipt.
7. **Receipt** — show `verificationState` (`replay_merkle_ok` / `live_proof_fetched` / `onchain_cpi_ok`). Never claim “anchored” without CPI.

## Optional (not judged)

Season / Squads / Whistleboard are labeled **Experimental**.

## Offline fallback

Synthetic seed fixtures remain available when `TXLINE_SOURCE=replay` without the cassette demo.
