// ─────────────────────────────────────────────────────────────────────────────
// TxLINE soccer stat-key encoding — SINGLE SOURCE OF TRUTH.
//
// Per the TxLINE soccer feed docs the on-chain stat key is encoded as:
//
//     statKey = (period * 1000) + baseKey
//
// Base keys 1..8 cover {goals, yellow cards, red cards, corners} for each of the
// two participants. Period multipliers: H1=+1000, H2=+2000, ET1=+3000,
// ET2=+4000, PE=+5000. Period 0 is the full-match aggregate, which is what every
// MVP market settles on (period: "full_time").
//
// ⚠️ ASSUMPTION (documented in TXLINE_ENDPOINTS.md / RISKS.md): the exact
// ordering of the 8 base keys is inferred. It is isolated here so a single edit
// corrects every predicate, receipt and on-chain call if TxLINE's PDF differs.
// ─────────────────────────────────────────────────────────────────────────────

export const PERIOD = {
  FULL_MATCH: 0,
  H1: 1,
  H2: 2,
  ET1: 3,
  ET2: 4,
  PENALTIES: 5,
} as const;

/** base key (1..8): {stat} for {participant}. */
export const BASE_KEY = {
  P1_GOALS: 1,
  P2_GOALS: 2,
  P1_YELLOW: 3,
  P2_YELLOW: 4,
  P1_RED: 5,
  P2_RED: 6,
  P1_CORNERS: 7,
  P2_CORNERS: 8,
} as const;

export type BaseKey = (typeof BASE_KEY)[keyof typeof BASE_KEY];

/** Compose a TxLINE composite stat key. */
export function statKey(base: BaseKey, period: number = PERIOD.FULL_MATCH): number {
  return period * 1000 + base;
}

/** Decompose a composite key back into { period, base }. */
export function decodeStatKey(key: number): { period: number; base: number } {
  return { period: Math.floor(key / 1000), base: key % 1000 };
}

const BASE_LABEL: Record<number, string> = {
  [BASE_KEY.P1_GOALS]: "Home goals",
  [BASE_KEY.P2_GOALS]: "Away goals",
  [BASE_KEY.P1_YELLOW]: "Home yellow cards",
  [BASE_KEY.P2_YELLOW]: "Away yellow cards",
  [BASE_KEY.P1_RED]: "Home red cards",
  [BASE_KEY.P2_RED]: "Away red cards",
  [BASE_KEY.P1_CORNERS]: "Home corners",
  [BASE_KEY.P2_CORNERS]: "Away corners",
};

const PERIOD_LABEL: Record<number, string> = {
  [PERIOD.FULL_MATCH]: "Full time",
  [PERIOD.H1]: "1st half",
  [PERIOD.H2]: "2nd half",
  [PERIOD.ET1]: "ET 1st half",
  [PERIOD.ET2]: "ET 2nd half",
  [PERIOD.PENALTIES]: "Penalties",
};

/** Human-readable label for a composite stat key, e.g. "Full time · Home goals". */
export function statKeyLabel(key: number): string {
  const { period, base } = decodeStatKey(key);
  const baseLabel = BASE_LABEL[base] ?? `base#${base}`;
  const periodLabel = PERIOD_LABEL[period] ?? `period#${period}`;
  return `${periodLabel} · ${baseLabel}`;
}

// ── Reading values out of normalized match state ────────────────────────────
// The replay/live ingestor maintains full-match aggregates on the Fixture. This
// resolver maps a composite stat key to the corresponding aggregate so the
// predicate engine and proof builder agree exactly.

export interface StatSource {
  score: { home: number; away: number };
  corners: { home: number; away: number };
  yellowCards: { home: number; away: number };
  redCards: { home: number; away: number };
  /** Which side scored first (from the event stream); undefined if unknown. */
  firstScorer?: "home" | "away";
}

/** Canonical predicate token for a composite stat key, e.g. "full_time.home_corners". */
export function statToken(key: number): string {
  const { period, base } = decodeStatKey(key);
  const baseToken: Record<number, string> = {
    [BASE_KEY.P1_GOALS]: "home_goals",
    [BASE_KEY.P2_GOALS]: "away_goals",
    [BASE_KEY.P1_YELLOW]: "home_yellow_cards",
    [BASE_KEY.P2_YELLOW]: "away_yellow_cards",
    [BASE_KEY.P1_RED]: "home_red_cards",
    [BASE_KEY.P2_RED]: "away_red_cards",
    [BASE_KEY.P1_CORNERS]: "home_corners",
    [BASE_KEY.P2_CORNERS]: "away_corners",
  };
  const periodToken: Record<number, string> = {
    [PERIOD.FULL_MATCH]: "full_time",
    [PERIOD.H1]: "first_half",
    [PERIOD.H2]: "second_half",
  };
  return `${periodToken[period] ?? `period${period}`}.${baseToken[base] ?? `stat${base}`}`;
}

/** Resolve the integer value of a composite stat key from normalized state. */
export function readStat(src: StatSource, key: number): number {
  const { base } = decodeStatKey(key);
  switch (base) {
    case BASE_KEY.P1_GOALS:
      return src.score.home;
    case BASE_KEY.P2_GOALS:
      return src.score.away;
    case BASE_KEY.P1_YELLOW:
      return src.yellowCards.home;
    case BASE_KEY.P2_YELLOW:
      return src.yellowCards.away;
    case BASE_KEY.P1_RED:
      return src.redCards.home;
    case BASE_KEY.P2_RED:
      return src.redCards.away;
    case BASE_KEY.P1_CORNERS:
      return src.corners.home;
    case BASE_KEY.P2_CORNERS:
      return src.corners.away;
    default:
      throw new Error(`Unsupported stat base key: ${base}`);
  }
}

// ── TxLINE game-phase ids (1..19) ───────────────────────────────────────────
export const GAME_STATE_LABEL: Record<number, string> = {
  1: "Not started",
  2: "1st half",
  3: "Half time",
  4: "2nd half",
  5: "Full time",
  6: "Extra time 1st half",
  7: "ET half time",
  8: "Extra time 2nd half",
  9: "Penalties",
  10: "Finished after ET",
  11: "Finished after penalties",
  12: "Final",
  13: "Suspended",
  14: "Interrupted",
  15: "Abandoned",
  16: "Awarded",
  17: "Delayed",
  18: "Cancelled",
  19: "Postponed",
};

/** TxLINE finalisation records set statusId/period to 100 (game_finalised). */
export const FINAL_PERIOD = 100;
export const STATUS_FULL_TIME_LEGACY = 5;
export const STATUS_FINALISED = 100;

/** True for any game state that represents a settled / final match. */
export function isFinalGameState(state: number): boolean {
  return state === 5 || state === 10 || state === 11 || state === 12 || state === STATUS_FINALISED;
}

/** Detect finality from a raw or normalized score event. */
export function isFinalScoreEvent(ev: {
  action?: string;
  statusId?: number;
  period?: number;
  gameState?: number;
}): boolean {
  if (ev.action === "game_finalised") return true;
  if (ev.statusId === STATUS_FULL_TIME_LEGACY || ev.statusId === STATUS_FINALISED) return true;
  if (ev.period === FINAL_PERIOD) return true;
  if (ev.gameState !== undefined && isFinalGameState(ev.gameState)) return true;
  return false;
}

export type FinalitySource = "status_5" | "game_finalised" | "period_100" | "replay" | "synthetic";

export function finalitySourceOf(ev: {
  action?: string;
  statusId?: number;
  period?: number;
}): FinalitySource | null {
  if (ev.action === "game_finalised") return "game_finalised";
  if (ev.period === FINAL_PERIOD || ev.statusId === STATUS_FINALISED) return "period_100";
  if (ev.statusId === STATUS_FULL_TIME_LEGACY) return "status_5";
  return null;
}

export function gameStateLabel(state: number): string {
  if (state === STATUS_FINALISED) return "Final (game_finalised)";
  return GAME_STATE_LABEL[state] ?? `state#${state}`;
}
