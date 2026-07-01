# TxLINE endpoints & data used

All TxLINE access is isolated behind `lib/txline/` so the rest of the app is
data-source agnostic. The live client (`liveClient.ts`) implements the endpoints
below; the replay client (`replayClient.ts`) mirrors the same interface over a
captured TxLINE-shaped log and generates equivalent three-stage proofs.

Base URLs: `https://txline.txodds.com` (prod), `http://txline-dev.txodds.com`
(dev / devnet).

## Authentication
1. `POST /auth/guest/start` → `{ "token": "<JWT>" }` — guest JWT, valid 30 days.
2. World Cup **free tier** grants instant World Cup + International Friendlies
   access (Service Level 1 = 60s delay, Service Level 12 = real-time).
3. Every data call sends two headers:
   - `Authorization: Bearer <JWT>`
   - `X-Api-Token: <long-lived API token>`

Configured via `.env`: `TXLINE_API_TOKEN`, optional `TXLINE_GUEST_JWT`,
`TXLINE_BASE_URL`, `TXLINE_COMPETITION_ID`.

## Endpoints consumed

| # | Endpoint | Method | Used for | Code |
|---|----------|--------|----------|------|
| 1 | `/auth/guest/start` | POST | Obtain guest JWT | `liveClient.ensureJwt()` |
| 2 | `/api/fixtures/snapshot?startEpochDay&competitionId` | GET | List World Cup fixtures → markets | `liveClient.listFixtures()` |
| 3 | `/api/scores/stream?fixtureId` | GET (SSE) | Live score/corner/card updates → match state | live ingest (replayed in demo) |
| 4 | `/api/scores/stat-validation?fixtureId&seq&statKey&statKey2` | GET | Three-stage Merkle proof for settlement | `liveClient.getStatValidation()` |

### Fixtures snapshot — response (fields used)
```jsonc
[{
  "FixtureId": 17588227, "Competition": "FIFA World Cup 2026", "CompetitionId": 4242,
  "Participant1": "Brazil", "Participant1Id": 311, "Participant1IsHome": true,
  "Participant2": "Argentina", "Participant2Id": 318,
  "StartTime": 1782560000, "Ts": 1782550000
}]
```
We normalize home/away using `Participant1IsHome`.

### Scores SSE — event shape
- Data events: `id = "timestamp:index"`, `data` = a Scores record with
  `fixtureId, gameState, seq, action, participant1Id, participant2Id, …` plus
  sport-specific nested score/stat fields.
- Heartbeats: `event: heartbeat`, `data: {"Ts": …}`.
- Resume with `Last-Event-ID`.

### Stat-validation — `ScoresStatValidation` (the proof)
```jsonc
{
  "ts": 0,
  "statToProve":  { "key": 1, "value": 3, "period": 0 },
  "statToProve2": { "key": 2, "value": 2, "period": 0 },   // optional 2nd stat
  "eventStatRoot": "<hex/binary>",
  "summary": {
    "fixtureId": 17588227,
    "updateStats": { "updateCount": 12, "minTimestamp": 0, "maxTimestamp": 0 },
    "eventStatsSubTreeRoot": "<hex/binary>"
  },
  "statProof":     [ { "hash": "<hex>", "isRightSibling": true } ],
  "subTreeProof":  [ { "hash": "<hex>", "isRightSibling": true } ],
  "mainTreeProof": [ { "hash": "<hex>", "isRightSibling": true } ],
  "statProof2":    [ { "hash": "<hex>", "isRightSibling": true } ]
}
```
The three proofs chain: **stat leaf → `eventStatRoot` → `eventStatsSubTreeRoot`
→ daily batch root** (the root the Txoracle program anchors on-chain). Verified
in `lib/merkle.ts`.

## Stat-key encoding (`lib/stats.ts`)

TxLINE composite key: **`statKey = period*1000 + baseKey`**.

| baseKey | meaning | | period | code |
|---|---|---|---|---|
| 1 | home (participant1) goals | | 0 | full match |
| 2 | away (participant2) goals | | 1 | 1st half (+1000) |
| 3 | home yellow cards | | 2 | 2nd half (+2000) |
| 4 | away yellow cards | | 3 | ET 1st half (+3000) |
| 5 | home red cards | | 4 | ET 2nd half (+4000) |
| 6 | away red cards | | 5 | penalties (+5000) |
| 7 | home corners | | | |
| 8 | away corners | | | |

⚠️ **Assumption:** the docs confirm 8 base keys covering {goals, yellow, red,
corners} × 2 participants and the period multipliers, but the exact ordering of
the 8 base keys is inferred. It is isolated in `lib/stats.ts` so a single edit
re-aligns every predicate, proof and on-chain call if the official PDF differs.
Game-phase ids (1–19) are also mapped there (`isFinalGameState`, `gameStateLabel`).

## On-chain (TxLINE Txoracle)
- Devnet program id: `6pW64gN1s2uqjHkn1unFeEjAwJkPGHoppGvS715wyP2J` (txoracle v1.5.2).
- Daily roots PDA seeds: `["daily_scores_roots", epochDay (2-byte LE)]`.
- `validateStat(targetTs, fixtureSummary, fixtureProof, mainTreeProof, predicate,
  stat1, stat2?, operator?)` — our program CPIs into this (`settle_market`).
- Predicate (on-chain): `{ threshold, comparison: greaterThan | lessThan }`;
  two-stat predicates use an operator (e.g. subtract). Mirrors our off-chain
  predicate engine.
