# TxLINE endpoints & data used

All TxLINE access is isolated behind `lib/txline/` so the rest of the app is
data-source agnostic. `liveClient.ts` implements the endpoints below;
`replayClient.ts` mirrors the same interface over a captured TxLINE-shaped log.
Everything here was **confirmed against the live World Cup API**.

Base URL: `https://txline.txodds.com` (prod) / `http://txline-dev.txodds.com` (dev).

## Authentication
1. `POST /auth/guest/start` → `{ "token": "<JWT>" }` — guest JWT (30-day).
2. World Cup **free tier** gives instant access. Every data call sends:
   - `Authorization: Bearer <JWT>`
   - `X-Api-Token: <long-lived API token>`

Config via `.env.local`: `TXLINE_API_TOKEN`, `TXLINE_COMPETITION_ID` (=`72` for
World Cup), `TXLINE_BASE_URL`, optional `TXLINE_GUEST_JWT`.

## Endpoints consumed

| # | Endpoint | Method | Used for | Code |
|---|----------|--------|----------|------|
| 1 | `/auth/guest/start` | POST | Guest JWT | `ensureJwt()` |
| 2 | `/api/fixtures/snapshot?competitionId=72&startEpochDay=` | GET | Real WC schedule → markets (past + forward windows, deduped) | `listFixtures()` |
| 3 | `/api/scores/snapshot/{fixtureId}` | GET | Current scores/stats for a fixture (live + final) | `getScores()` |
| 4 | `/api/scores/stat-validation?fixtureId&seq&statKey&statKey2` | GET | Three-stage Merkle settlement proof | `getStatValidation()` |
| 5 | `/api/scores/stream` | GET (SSE) | Real-time event stream → live micro-markets (`ingestEvent`) | `streamEvents()` |

Also available and documented: `/api/scores/historical/{id}` (full sequence, fixtures 6h–2wk old; **SSE-framed**, not a JSON array), `/api/fixtures/validation` (fixture proofs), `/api/odds/*`.

### Stream framing (confirmed live)
Data messages carry `id: <timestamp>:<index>` + `data: {Scores record}`;
heartbeats are `event: heartbeat`. Resume with the `Last-Event-ID` header. One
global stream covers all fixtures (optional `?fixtureId=` filter). Frames carry
`Participant1IsHome`, which we use to map participant-relative stat keys to
home/away. Under Next.js, fetch the stream with `cache: "no-store"`.

### ⚠️ Real-feed specifics (things that bit us — now handled)
- **`StartTime` / `Ts` are milliseconds** → divide by 1000 for unix seconds.
- **Proof hashes are byte arrays** (`[183,104,…]`, 32 bytes) → converted to hex.
- **World Cup `CompetitionId` = 72** (Friendlies = 430).
- **`GameState` is uselessly always `"scheduled"`** — we derive live/finished from
  `StatusId` (5 = full time) **plus kickoff age + feed freshness** instead.
- The scores snapshot returns an **array of events**; the highest-`Seq` event
  carries the latest cumulative `Stats` map.

### Fixtures snapshot — response fields used
`FixtureId, CompetitionId, Competition, Participant1(Id), Participant2(Id),
Participant1IsHome, StartTime(ms), Ts(ms)`. Home/away normalized via
`Participant1IsHome`.

### Scores snapshot — key fields
Each event: `FixtureId, Seq, Ts(ms), StatusId, Clock{Running,Seconds},
Participant1IsHome, Score{Participant1/2 → Total/H1/H2 → {Goals,YellowCards,…}},
Stats{ "<compositeKey>": value }`. We read the latest event's `Stats`.

### stat-validation — `ScoresStatValidation`
```jsonc
{
  "ts": 0,
  "statToProve":  { "key": 1, "value": 5, "period": 0 },
  "statToProve2": { "key": 2, "value": 0, "period": 0 },
  "eventStatRoot": "<bytes>",
  "summary": { "fixtureId": …, "updateStats": {…}, "eventStatsSubTreeRoot": "<bytes>" },
  "statProof":     [ { "hash": [ …32 bytes… ], "isRightSibling": true } ],
  "subTreeProof":  [ … ],
  "mainTreeProof": [ … ],
  "statProof2":    [ … ]
}
```
Chains **stat leaf → eventStatRoot → eventStatsSubTreeRoot → daily batch root**
(the root anchored on-chain by Txoracle).

## Stat-key encoding (`lib/stats.ts`) — CONFIRMED against the live feed

`statKey = period*1000 + baseKey`. Verified via the live `Stats` map (e.g. a
match with `Score.Participant1.Total.Goals = 2` had `Stats["1"] = 2`, and
`Participant2.Total.YellowCards = 2` had `Stats["4"] = 2`):

| baseKey | meaning | | period | code |
|---|---|---|---|---|
| 1 | home goals | | 0 | full match |
| 2 | away goals | | 1 | 1st half (+1000) |
| 3 | home yellow | | 2 | 2nd half (+2000) |
| 4 | away yellow | | 3 | ET1 (+3000) |
| 5 | home red | | 4 | ET2 (+4000) |
| 6 | away red | | 5 | penalties (+5000) |
| 7 | home corners | | | |
| 8 | away corners | | | |

(Odd = participant1, even = participant2; the app aligns participant→home/away via
`Participant1IsHome`.) The mapping we originally flagged as an assumption is now
**verified correct against real data.**

## On-chain (TxLINE Txoracle)
- Devnet program id: `6pW64gN1s2uqjHkn1unFeEjAwJkPGHoppGvS715wyP2J`.
- Daily roots PDA seeds: `["daily_scores_roots", epochDay (2-byte LE)]`.
- `validateStat(targetTs, fixtureSummary, fixtureProof, mainTreeProof, predicate,
  stat1, stat2?, operator?)` — our `settle_market` CPIs into this.
