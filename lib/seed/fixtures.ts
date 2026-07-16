// ─────────────────────────────────────────────────────────────────────────────
// Seed World Cup 2026 fixtures + TxLINE-shaped replay timelines.
//
// Each timeline is a sequence of cumulative match snapshots that mimic the
// Scores records TxLINE streams over /api/scores/stream. The replay engine
// advances through them to drive markets from kickoff to settlement, so the
// demo never depends on a live match being in progress at review time.
//
// Stat values are full-match aggregates and feed the predicate engine directly.
// ─────────────────────────────────────────────────────────────────────────────

export interface ReplayEvent {
  seq: number;
  minute: number;
  gameState: number; // TxLINE game phase id
  label: string;
  score: { home: number; away: number };
  corners: { home: number; away: number };
  yellowCards: { home: number; away: number };
  redCards: { home: number; away: number };
  // Optional live-event fields (for micro-market triggers). When present,
  // `clockSec` gives sub-minute ordering so an opener lands a tick before its
  // resolver. `action`/`participant` mirror the TxLINE feed vocabulary.
  action?: string;
  participant?: 0 | 1 | 2;
  clockSec?: number;
}

export interface SeedFixture {
  fixtureId: string;
  competitionId: number;
  competition: string;
  homeTeamId: number;
  homeTeam: string;
  awayTeamId: number;
  awayTeam: string;
  /** Kickoff offset from server boot, in minutes (so seeds stay pure). */
  kickoffOffsetMin: number;
  timeline: ReplayEvent[];
}

// Compact builder: every field is cumulative at that minute.
function ev(
  seq: number,
  minute: number,
  gameState: number,
  home: number,
  away: number,
  ch: number,
  ca: number,
  yh: number,
  ya: number,
  rh: number,
  ra: number,
  label: string,
  action?: string,
  participant?: 0 | 1 | 2,
  clockSec?: number,
): ReplayEvent {
  return {
    seq,
    minute,
    gameState,
    label,
    score: { home, away },
    corners: { home: ch, away: ca },
    yellowCards: { home: yh, away: ya },
    redCards: { home: rh, away: ra },
    action,
    participant,
    clockSec: clockSec ?? minute * 60,
  };
}

const WC = 4242; // World Cup 2026 competition id (TxLINE assigns the real one)
const COMP = "FIFA World Cup 2026";

export const SEED_FIXTURES: SeedFixture[] = [
  // ── Feature fixture: high-scoring, every market resolves "interestingly" ──
  {
    fixtureId: "17588227",
    competitionId: WC,
    competition: COMP,
    homeTeamId: 311,
    homeTeam: "Brazil",
    awayTeamId: 318,
    awayTeam: "Argentina",
    kickoffOffsetMin: 5,
    timeline: [
      ev(1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, "Teams out at MetLife Stadium — kickoff imminent"),
      ev(2, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, "Kick-off — 1st half underway", "kickoff", 0),
      ev(3, 12, 2, 1, 0, 2, 1, 0, 0, 0, 0, "GOAL! Brazil 1-0 — Vinícius finishes a counter (12')", "goal", 1),
      ev(4, 23, 2, 1, 1, 2, 3, 0, 1, 0, 0, "GOAL! Argentina 1-1 — Álvarez levels it (23')", "goal", 2),
      // Corner micro opens here; no goal follows for ~11' so it settles NO.
      ev(5, 30, 2, 1, 1, 3, 3, 0, 1, 0, 0, "Corner — Brazil swing one in (30')", "corner", 1),
      ev(6, 41, 2, 2, 1, 4, 3, 1, 1, 0, 0, "GOAL! Brazil 2-1 — Rodrygo strikes before the break (41')", "goal", 1),
      ev(7, 45, 3, 2, 1, 4, 3, 1, 1, 0, 0, "Half time — Brazil 2-1 Argentina", "halftime_finalised", 0),
      ev(8, 46, 4, 2, 1, 4, 3, 1, 1, 0, 0, "2nd half underway", "kickoff", 0),
      // Dangerous free kick: danger possession then a free kick 15s later opens
      // the FREE KICK moment (60s window) — no goal follows, so it times out NO.
      ev(9, 55, 4, 2, 1, 4, 3, 1, 1, 0, 0, "Brazil building pressure on the edge of the box (55')", "danger_possession", 1, 3300),
      ev(10, 55, 4, 2, 1, 4, 3, 1, 1, 0, 0, "Free kick Brazil — dangerous position! (55')", "free_kick", 1, 3315),
      // Penalty micro opens at 66' (score 2-1) — locks + resolves YES on the 67' goal.
      ev(11, 66, 4, 2, 1, 5, 4, 2, 1, 0, 0, "PENALTY to Argentina! Messi steps up… (66')", "penalty", 2, 3960),
      ev(12, 67, 4, 2, 2, 5, 4, 2, 1, 0, 0, "GOAL! Argentina 2-2 — Messi buries the penalty (67')", "goal", 2, 4020),
      ev(13, 74, 4, 2, 2, 5, 5, 2, 2, 0, 0, "Yellow card — Argentina (74')", "yellow_card", 2),
      // Red card opens the recursive RED CARD reaction market (opponent to score).
      ev(14, 75, 4, 2, 2, 5, 5, 2, 2, 0, 1, "RED CARD — Argentina! Down to ten (75')", "red_card", 2, 4500),
      // Danger→shot micro opens at 77:40 — resolves YES on the 78' goal (20s later).
      ev(15, 77, 4, 2, 2, 5, 5, 2, 2, 0, 1, "Brazil pouring forward — dangerous attack! (77')", "high_danger_possession", 1, 4660),
      ev(16, 78, 4, 3, 2, 6, 5, 2, 2, 0, 1, "GOAL! Brazil 3-2 — Vinícius again, what a match! (78')", "goal", 1, 4680),
      ev(17, 90, 4, 3, 2, 6, 5, 2, 2, 0, 1, "Into added time — Brazil clinging on"),
      ev(18, 94, 5, 3, 2, 6, 5, 2, 2, 0, 1, "FULL TIME — Brazil 3-2 Argentina", "game_finalised", 0),
    ],
  },

  // ── Low-scoring 1-0: BTTS no, Over 2.5 no, home win ──
  {
    fixtureId: "17588301",
    competitionId: WC,
    competition: COMP,
    homeTeamId: 376,
    homeTeam: "France",
    awayTeamId: 372,
    awayTeam: "Germany",
    kickoffOffsetMin: 20,
    timeline: [
      ev(1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, "Pre-match in Dallas"),
      ev(2, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, "Kick-off"),
      ev(3, 31, 2, 0, 0, 3, 2, 1, 0, 0, 0, "Yellow card — France (31')"),
      ev(4, 45, 3, 0, 0, 4, 3, 1, 0, 0, 0, "Half time — goalless"),
      ev(5, 46, 4, 0, 0, 4, 3, 1, 0, 0, 0, "2nd half underway"),
      ev(6, 58, 4, 1, 0, 5, 3, 1, 1, 0, 0, "GOAL! France 1-0 — Mbappé clinical (58')"),
      ev(7, 83, 4, 1, 0, 6, 5, 1, 2, 0, 0, "Germany pushing for an equaliser"),
      ev(8, 90, 4, 1, 0, 7, 6, 2, 2, 0, 0, "Four minutes added"),
      ev(9, 94, 5, 1, 0, 7, 6, 2, 2, 0, 0, "FULL TIME — France 1-0 Germany"),
    ],
  },

  // ── 2-2 draw: draw, BTTS yes, Over 2.5 yes ──
  {
    fixtureId: "17588355",
    competitionId: WC,
    competition: COMP,
    homeTeamId: 354,
    homeTeam: "Spain",
    awayTeamId: 360,
    awayTeam: "Portugal",
    kickoffOffsetMin: 35,
    timeline: [
      ev(1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, "Iberian derby in Mexico City"),
      ev(2, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, "Kick-off"),
      ev(3, 18, 2, 0, 1, 1, 2, 0, 0, 0, 0, "GOAL! Portugal 0-1 — Ronaldo (18')"),
      ev(4, 35, 2, 1, 1, 3, 2, 0, 1, 0, 0, "GOAL! Spain 1-1 — Yamal (35')"),
      ev(5, 45, 3, 1, 1, 3, 3, 0, 1, 0, 0, "Half time — 1-1"),
      ev(6, 46, 4, 1, 1, 3, 3, 0, 1, 0, 0, "2nd half underway"),
      ev(7, 62, 4, 2, 1, 5, 4, 1, 1, 0, 0, "GOAL! Spain 2-1 — Pedri (62')"),
      ev(8, 88, 4, 2, 2, 6, 6, 1, 2, 0, 0, "GOAL! Portugal 2-2 — late drama (88')"),
      ev(9, 90, 4, 2, 2, 6, 6, 1, 2, 0, 0, "Three added"),
      ev(10, 93, 5, 2, 2, 6, 6, 1, 2, 0, 0, "FULL TIME — Spain 2-2 Portugal"),
    ],
  },

  // ── 2-1 with a red card and a corners-heavy game ──
  {
    fixtureId: "17588478",
    competitionId: WC,
    competition: COMP,
    homeTeamId: 401,
    homeTeam: "USA",
    awayTeamId: 405,
    awayTeam: "Mexico",
    kickoffOffsetMin: 60,
    timeline: [
      ev(1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, "Host nation in Los Angeles"),
      ev(2, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, "Kick-off"),
      ev(3, 9, 2, 1, 0, 2, 1, 0, 0, 0, 0, "GOAL! USA 1-0 — Pulisic early (9')"),
      ev(4, 27, 2, 1, 1, 3, 3, 1, 1, 0, 0, "GOAL! Mexico 1-1 (27')"),
      ev(5, 44, 2, 1, 1, 4, 4, 2, 1, 0, 0, "Yellow card — USA (44')"),
      ev(6, 45, 3, 1, 1, 4, 4, 2, 1, 0, 0, "Half time — 1-1"),
      ev(7, 46, 4, 1, 1, 4, 4, 2, 1, 0, 0, "2nd half underway"),
      ev(8, 61, 4, 1, 1, 6, 5, 2, 2, 0, 1, "RED CARD — Mexico down to ten (61')"),
      ev(9, 79, 4, 2, 1, 8, 5, 2, 2, 0, 1, "GOAL! USA 2-1 — the man advantage tells (79')"),
      ev(10, 90, 4, 2, 1, 9, 6, 3, 2, 0, 1, "Five minutes added"),
      ev(11, 95, 5, 2, 1, 9, 6, 3, 2, 0, 1, "FULL TIME — USA 2-1 Mexico"),
    ],
  },

  // ── Upcoming-only fixtures (markets open, no replay run by default) ──
  {
    fixtureId: "17588522",
    competitionId: WC,
    competition: COMP,
    homeTeamId: 412,
    homeTeam: "Japan",
    awayTeamId: 388,
    awayTeam: "Croatia",
    kickoffOffsetMin: 120,
    timeline: [
      ev(1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, "Awaiting kick-off in Toronto"),
      ev(2, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, "Kick-off"),
      ev(3, 38, 2, 0, 1, 2, 3, 0, 1, 0, 0, "GOAL! Croatia 0-1 (38')"),
      ev(4, 45, 3, 0, 1, 2, 3, 0, 1, 0, 0, "Half time"),
      ev(5, 46, 4, 0, 1, 2, 3, 0, 1, 0, 0, "2nd half underway"),
      ev(6, 70, 4, 1, 1, 4, 4, 1, 1, 0, 0, "GOAL! Japan 1-1 (70')"),
      ev(7, 85, 4, 1, 2, 4, 6, 1, 2, 0, 0, "GOAL! Croatia 1-2 (85')"),
      ev(8, 92, 5, 1, 2, 4, 6, 1, 2, 0, 0, "FULL TIME — Japan 1-2 Croatia"),
    ],
  },

  {
    fixtureId: "17588590",
    competitionId: WC,
    competition: COMP,
    homeTeamId: 421,
    homeTeam: "England",
    awayTeamId: 366,
    awayTeam: "Netherlands",
    kickoffOffsetMin: 180,
    timeline: [
      ev(1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, "Awaiting kick-off in Boston"),
      ev(2, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, "Kick-off"),
      ev(3, 22, 2, 1, 0, 3, 1, 0, 0, 0, 0, "GOAL! England 1-0 (22')"),
      ev(4, 45, 3, 1, 0, 5, 2, 1, 0, 0, 0, "Half time"),
      ev(5, 46, 4, 1, 0, 5, 2, 1, 0, 0, 0, "2nd half underway"),
      ev(6, 73, 4, 2, 0, 7, 4, 1, 1, 0, 0, "GOAL! England 2-0 (73')"),
      ev(7, 90, 4, 2, 0, 8, 5, 2, 1, 0, 0, "Three added"),
      ev(8, 93, 5, 2, 0, 8, 5, 2, 1, 0, 0, "FULL TIME — England 2-0 Netherlands"),
    ],
  },
];

export function getSeedFixture(fixtureId: string): SeedFixture | undefined {
  return SEED_FIXTURES.find((f) => f.fixtureId === fixtureId);
}
