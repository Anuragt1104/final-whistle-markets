// ─────────────────────────────────────────────────────────────────────────────
// Live micro-market engine — pure trigger logic + event adapters.
//
// A single normalized MatchEvent feeds store.ingestEvent(); this module only
// decides WHEN a moment opens, locks, and how it resolves — and how it reads
// to a fan (broadcast-register banners, punchy outcomes). No store import.
//
// Trigger selection is deliberately opinionated: big moments only (penalties,
// dangerous free kicks, corners, box pressure, VAR) — never throw-ins or
// routine possession, so every card that appears is worth interrupting a fan.
// ─────────────────────────────────────────────────────────────────────────────

import type { Market, MatchEvent } from "./types";
import type { ReplayEvent } from "./seed/fixtures";

// ── adapters ────────────────────────────────────────────────────────────────

/** Convert a seed ReplayEvent (cumulative fields) into a normalized MatchEvent. */
export function normalizeReplayEvent(fixtureId: string, re: ReplayEvent): MatchEvent {
  return {
    fixtureId,
    seq: re.seq,
    tsMs: 0,
    clockSec: re.clockSec ?? re.minute * 60,
    clockRunning: re.gameState === 2 || re.gameState === 4,
    action: re.action ?? "update",
    participant: re.participant ?? 0,
    statusId: re.gameState, // 1..5 lines up with the in-play/<5 gate
    gameState: re.gameState,
    stats: {
      1: re.score.home,
      2: re.score.away,
      3: re.yellowCards.home,
      4: re.yellowCards.away,
      5: re.redCards.home,
      6: re.redCards.away,
      7: re.corners.home,
      8: re.corners.away,
    },
  };
}

/** Convert a live TxLINE SSE Scores frame into a normalized MatchEvent.
 *
 *  TxLINE composite keys are participant-relative (odd = participant1, even =
 *  participant2) while MatchEvent.stats is home/away-relative (odd = home).
 *  Frames carry `Participant1IsHome`; when participant1 is the AWAY side we
 *  swap each odd/even pair and flip the Participant index. `p1IsHomeFallback`
 *  covers frames that omit the flag (cached per fixture by the caller).
 */
export function normalizeLiveFrame(
  fixtureId: string,
  raw: any,
  p1IsHomeFallback = true,
): MatchEvent {
  const p1IsHome: boolean =
    typeof raw?.Participant1IsHome === "boolean" ? raw.Participant1IsHome : p1IsHomeFallback;

  const stats: Record<number, number> = {};
  if (raw?.Stats && typeof raw.Stats === "object") {
    for (const [k, v] of Object.entries(raw.Stats)) {
      const nk = Number(k);
      if (!Number.isFinite(nk)) continue;
      const value = Number(v) || 0;
      if (p1IsHome) {
        stats[nk] = value;
      } else {
        // swap each odd/even pair within the same period block
        const base = nk % 1000;
        const period = nk - base;
        const swapped = base % 2 === 1 ? period + base + 1 : period + base - 1;
        stats[swapped] = value;
      }
    }
  }

  const rawParticipant = raw?.Participant === 1 || raw?.Participant === 2 ? raw.Participant : 0;
  const participant = (
    rawParticipant === 0 ? 0 : p1IsHome ? rawParticipant : rawParticipant === 1 ? 2 : 1
  ) as 0 | 1 | 2;

  const statusId = Number(raw?.StatusId) || 0;
  // Feed StatusId: 1=1st half, 3=half time, 4=2nd half, 5=full time.
  // Our game-phase vocabulary: 2=1st half, 3=HT, 4=2nd half, 5=FT.
  const gameState = statusId >= 3 ? statusId : statusId >= 1 ? 2 : 1;
  return {
    fixtureId,
    seq: Number(raw?.Seq) || 0,
    tsMs: Number(raw?.Ts) || 0,
    clockSec: Number(raw?.Clock?.Seconds) || 0,
    clockRunning: !!raw?.Clock?.Running,
    action: String(raw?.Action ?? "update"),
    participant,
    statusId,
    gameState,
    stats,
  };
}

// ── trigger rules ─────────────────────────────────────────────────────────

/** Recent-events context (most-recent first) so openers can read the play. */
export interface MatchContext {
  recent: MatchEvent[];
}

export interface TriggerRule {
  name: string;
  /** Broadcast banner, e.g. "PENALTY — ARGENTINA". `side` may be "". */
  banner(side: string): string;
  /** The hook a fan answers. */
  question: string;
  /** Outcome button labels (ids stay yes/no). */
  outcomes: { yes: string; no: string };
  windowSec: number;
  /** starting Yes price in [0,1]. */
  prior: number;
  shouldOpen(ev: MatchEvent, ctx: MatchContext): boolean;
  shouldLock(ev: MatchEvent, m: Market): boolean;
  resolve(ev: MatchEvent, m: Market): "yes" | "no" | null;
}

const goalsKey = (participant: number) => (participant === 2 ? 2 : 1);

function goalScoredForSide(ev: MatchEvent, m: Market): boolean {
  const p = m.micro?.participant ?? 1;
  const k = goalsKey(p);
  return (ev.stats[k] ?? 0) > (m.micro?.baselineStats[k] ?? 0);
}

function isPeriodEnd(ev: MatchEvent): boolean {
  return (
    ev.action === "halftime_finalised" ||
    ev.action === "game_finalised" ||
    ev.statusId === 5 ||
    ev.statusId === 100
  );
}

function timedOut(ev: MatchEvent, m: Market, windowSec: number): boolean {
  return m.micro !== undefined && ev.clockSec - m.micro.openedClockSec >= windowSec;
}

/** True while the event is still inside the market's window (a late goal that
 *  arrives after the window must NOT resolve YES). */
function withinWindow(ev: MatchEvent, m: Market, windowSec: number): boolean {
  return m.micro !== undefined && ev.clockSec - m.micro.openedClockSec <= windowSec;
}

/** Did the same side have dangerous possession within `lookbackSec` before ev? */
function dangerJustBefore(ev: MatchEvent, ctx: MatchContext, lookbackSec: number): boolean {
  for (const r of ctx.recent) {
    if (ev.clockSec - r.clockSec > lookbackSec) break; // recent is most-recent first
    if (
      (r.action === "high_danger_possession" || r.action === "danger_possession") &&
      r.participant === ev.participant
    ) {
      return true;
    }
  }
  return false;
}

// Actions that mean a penalty spot-kick has actually been taken (resolves it).
const PENALTY_RESOLVERS = new Set(["goal", "shot", "free_kick", "goal_kick", "corner", "throw_in", "kickoff"]);

export const TRIGGERS: TriggerRule[] = [
  {
    name: "penalty_scored",
    banner: (side) => (side ? `PENALTY — ${side.toUpperCase()}` : "PENALTY"),
    question: "Does it hit the net?",
    outcomes: { yes: "Scores", no: "Missed" },
    windowSec: 150,
    prior: 0.75,
    shouldOpen: (ev) => ev.action === "penalty" && ev.statusId < 5,
    shouldLock: (ev, m) =>
      ev.seq > (m.micro?.openedSeq ?? 0) &&
      (PENALTY_RESOLVERS.has(ev.action) || goalScoredForSide(ev, m) || isPeriodEnd(ev) || timedOut(ev, m, 150)),
    resolve: (ev, m) => (goalScoredForSide(ev, m) && withinWindow(ev, m, 150) ? "yes" : "no"),
  },
  {
    name: "freekick_goal",
    banner: (side) => (side ? `FREE KICK — ${side.toUpperCase()}` : "FREE KICK"),
    question: "Goal inside 60 seconds?",
    outcomes: { yes: "Goal", no: "No goal" },
    windowSec: 60,
    prior: 0.18,
    // Only DANGEROUS free kicks: the same side must have had (high-)danger
    // possession in the previous ~20s. Routine midfield free kicks stay silent.
    shouldOpen: (ev, ctx) =>
      ev.action === "free_kick" && ev.statusId < 5 && ev.participant !== 0 && dangerJustBefore(ev, ctx, 20),
    shouldLock: (ev, m) =>
      (goalScoredForSide(ev, m) && withinWindow(ev, m, 60)) || timedOut(ev, m, 60) || isPeriodEnd(ev),
    resolve: (ev, m) => (goalScoredForSide(ev, m) && withinWindow(ev, m, 60) ? "yes" : "no"),
  },
  {
    name: "corner_to_goal",
    banner: (side) => (side ? `CORNER — ${side.toUpperCase()}` : "CORNER"),
    question: "Goal inside 45 seconds?",
    outcomes: { yes: "Goal", no: "Cleared" },
    windowSec: 45,
    prior: 0.12,
    shouldOpen: (ev) => ev.action === "corner" && ev.statusId < 5,
    shouldLock: (ev, m) =>
      (goalScoredForSide(ev, m) && withinWindow(ev, m, 45)) || timedOut(ev, m, 45) || isPeriodEnd(ev),
    resolve: (ev, m) => (goalScoredForSide(ev, m) && withinWindow(ev, m, 45) ? "yes" : "no"),
  },
  {
    name: "danger_to_shot",
    banner: (side) => (side ? `${side.toUpperCase()} ARE IN` : "BIG CHANCE"),
    question: "Shot away inside 30 seconds?",
    outcomes: { yes: "Shot", no: "Snuffed out" },
    windowSec: 30,
    prior: 0.4,
    shouldOpen: (ev) => ev.action === "high_danger_possession" && ev.statusId < 5,
    shouldLock: (ev, m) => {
      const p = m.micro?.participant ?? 1;
      if (ev.action === "shot" && ev.participant === p) return true; // early YES
      if (goalScoredForSide(ev, m)) return true; // early YES
      if (ev.action === "safe_possession") return true; // early NO
      if (ev.action === "possession" && ev.participant !== 0 && ev.participant !== p) return true; // flip → NO
      return timedOut(ev, m, 30) || isPeriodEnd(ev);
    },
    resolve: (ev, m) => {
      const p = m.micro?.participant ?? 1;
      if (!withinWindow(ev, m, 30)) return "no";
      if (goalScoredForSide(ev, m)) return "yes";
      if (ev.action === "shot" && ev.participant === p) return "yes";
      return "no";
    },
  },
  {
    name: "var_overturn",
    banner: () => "VAR CHECK",
    question: "Does the call flip?",
    outcomes: { yes: "Overturned", no: "Stands" },
    windowSec: 180,
    prior: 0.3,
    shouldOpen: (ev) => ev.action === "var" && ev.statusId < 5,
    shouldLock: (ev, m) =>
      ev.action === "var_end" || ev.action === "game_finalised" || timedOut(ev, m, 180),
    resolve: (ev, m) => {
      const base = m.micro?.baselineStats ?? {};
      for (const k of [1, 2, 3, 4, 5, 6]) {
        if ((ev.stats[k] ?? base[k] ?? 0) !== (base[k] ?? 0)) return "yes";
      }
      return "no";
    },
  },
  // ── Recursive / streaming chain markets (Living Market Graph) ────────────
  {
    name: "next_goal",
    banner: () => "WHO SCORES NEXT?",
    question: "Home side scores the next goal?",
    outcomes: { yes: "Home", no: "Away / none" },
    windowSec: 600,
    prior: 0.52,
    // Opens on every goal — the previous next_goal locks first in the same turn.
    shouldOpen: (ev) => ev.action === "goal" && ev.statusId < 5,
    shouldLock: (ev, m) =>
      ev.seq > (m.micro?.openedSeq ?? 0) &&
      (ev.action === "goal" || isPeriodEnd(ev) || timedOut(ev, m, 600)),
    resolve: (ev, m) => {
      if (ev.action !== "goal" || !withinWindow(ev, m, 600)) return "no";
      return ev.participant === 1 ? "yes" : "no";
    },
  },
  {
    name: "next_corner",
    banner: () => "NEXT CORNER",
    question: "Home wins the next corner?",
    outcomes: { yes: "Home", no: "Away" },
    windowSec: 480,
    prior: 0.5,
    // Spawn after a corner resolves (new corner action while prior next_corner may lock).
    shouldOpen: (ev) => ev.action === "corner" && ev.statusId < 5,
    shouldLock: (ev, m) =>
      ev.seq > (m.micro?.openedSeq ?? 0) &&
      (ev.action === "corner" || isPeriodEnd(ev) || timedOut(ev, m, 480)),
    resolve: (ev, m) => {
      if (ev.action !== "corner" || !withinWindow(ev, m, 480)) return "no";
      return ev.participant === 1 ? "yes" : "no";
    },
  },
  {
    name: "red_card_reaction",
    banner: (side) => (side ? `RED CARD — ${side.toUpperCase()}` : "RED CARD"),
    question: "Opponent scores before full time?",
    outcomes: { yes: "They score", no: "Hold firm" },
    windowSec: 900,
    prior: 0.55,
    shouldOpen: (ev, ctx) => {
      if (ev.statusId >= 5) return false;
      if (ev.action === "red_card" || ev.action === "sending_off") return ev.participant !== 0;
      const prev = ctx.recent[0];
      if (!prev) return false;
      const rh = (ev.stats[5] ?? 0) > (prev.stats[5] ?? 0);
      const ra = (ev.stats[6] ?? 0) > (prev.stats[6] ?? 0);
      return rh || ra;
    },
    shouldLock: (ev, m) => {
      const carded = m.micro?.participant ?? 0;
      const oppKey = carded === 1 ? 2 : carded === 2 ? 1 : 0;
      if (oppKey && (ev.stats[oppKey] ?? 0) > (m.micro?.baselineStats[oppKey] ?? 0)) return true;
      return isPeriodEnd(ev) || timedOut(ev, m, 900);
    },
    resolve: (ev, m) => {
      const carded = m.micro?.participant ?? 0;
      const oppKey = carded === 1 ? 2 : carded === 2 ? 1 : 0;
      if (!oppKey) return "no";
      return (ev.stats[oppKey] ?? 0) > (m.micro?.baselineStats[oppKey] ?? 0) ? "yes" : "no";
    },
  },
];

export function triggerByName(name: string): TriggerRule | undefined {
  return TRIGGERS.find((t) => t.name === name);
}

/** Infer red-carded side from a frame (action participant or red-stat delta). */
export function redCardSide(ev: MatchEvent, recent: MatchEvent[]): 0 | 1 | 2 {
  if (ev.participant === 1 || ev.participant === 2) return ev.participant;
  const prev = recent[0];
  if (!prev) return 0;
  if ((ev.stats[5] ?? 0) > (prev.stats[5] ?? 0)) return 1;
  if ((ev.stats[6] ?? 0) > (prev.stats[6] ?? 0)) return 2;
  return 0;
}
