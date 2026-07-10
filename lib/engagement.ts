// ─────────────────────────────────────────────────────────────────────────────
// Engagement layer — Whistle Points, Moment streaks, quests, ranks.
// Soft gamification: status & access, never pay-to-win odds.
// ─────────────────────────────────────────────────────────────────────────────

export const XP = {
  TRADE_MESO: 10,
  TRADE_MICRO: 25,
  MOMENT_WIN: 50,
  MOMENT_LOSS: 5,
  PARLAY_PLACE: 40,
  PARLAY_WIN: 120,
  QUEST_KICKOFF: 75,
  MATCH_PASS: 30,
  SQUAD_JOIN: 20,
  TIP_KEEPER: 15,
  DAILY_LOGIN: 10,
  MACRO_TRADE: 15,
} as const;

/** Consecutive Moment wins → stake multiplier on the next Moment (demo mUSDC). */
export function streakMultiplier(streak: number): number {
  if (streak >= 10) return 3;
  if (streak >= 5) return 2;
  if (streak >= 3) return 1.5;
  return 1;
}

export type RankId = "rookie" | "caller" | "whistler" | "oracle" | "final_whistle";

export function rankForXp(xp: number): { id: RankId; label: string; nextAt: number | null } {
  if (xp >= 5000) return { id: "final_whistle", label: "Final Whistle", nextAt: null };
  if (xp >= 2000) return { id: "oracle", label: "Oracle", nextAt: 5000 };
  if (xp >= 750) return { id: "whistler", label: "Whistler", nextAt: 2000 };
  if (xp >= 200) return { id: "caller", label: "Caller", nextAt: 750 };
  return { id: "rookie", label: "Rookie", nextAt: 200 };
}

export interface PlayerProfile {
  wallet: string;
  xp: number;
  momentStreak: number;
  bestMomentStreak: number;
  momentWins: number;
  momentLosses: number;
  mesoTrades: number;
  parlayWins: number;
  /** One free streak shield per week (unix sec of last use, 0 = unused this week). */
  streakShieldUsedAt: number;
  /** YYYY-MM-DD of last daily login drip. */
  lastLoginDay: string;
  /** Kickoff quest: meso + micro today. */
  questDay: string;
  questMesoDone: boolean;
  questMicroDone: boolean;
  questClaimed: boolean;
  badges: string[];
  createdAt: number;
  updatedAt: number;
}

export function emptyProfile(wallet: string, now: number): PlayerProfile {
  return {
    wallet,
    xp: 0,
    momentStreak: 0,
    bestMomentStreak: 0,
    momentWins: 0,
    momentLosses: 0,
    mesoTrades: 0,
    parlayWins: 0,
    streakShieldUsedAt: 0,
    lastLoginDay: "",
    questDay: "",
    questMesoDone: false,
    questMicroDone: false,
    questClaimed: false,
    badges: [],
    createdAt: now,
    updatedAt: now,
  };
}

export function dayKey(nowSec: number): string {
  return new Date(nowSec * 1000).toISOString().slice(0, 10);
}

export function weekStartSec(nowSec: number): number {
  const d = new Date(nowSec * 1000);
  const day = d.getUTCDay();
  const diff = (day + 6) % 7; // Monday = 0
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - diff);
  return Math.floor(d.getTime() / 1000);
}

export function canUseStreakShield(p: PlayerProfile, nowSec: number): boolean {
  return p.streakShieldUsedAt < weekStartSec(nowSec);
}

export function awardBadge(p: PlayerProfile, badge: string): void {
  if (!p.badges.includes(badge)) p.badges.push(badge);
}

export function hitRate(wins: number, losses: number): number {
  const t = wins + losses;
  return t === 0 ? 0 : wins / t;
}
