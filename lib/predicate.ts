// ─────────────────────────────────────────────────────────────────────────────
// Predicate engine — the deterministic core of settlement.
//
// Two responsibilities:
//   1. buildMarketSpec(): turn a template + fixture into a market (outcomes,
//      plain-language rule, canonical predicate).
//   2. resolve(): given final stats, compute the winning outcome. Pure and
//      deterministic — same inputs always produce the same outcome.
// ─────────────────────────────────────────────────────────────────────────────

import { BASE_KEY, PERIOD, readStat, statKey, statKeyLabel, type StatSource } from "./stats";
import type { Comparison, MarketTemplate, Outcome, Predicate } from "./types";

export interface MarketSpec {
  template: MarketTemplate;
  title: string;
  ruleText: string;
  outcomes: Outcome[];
  predicate: Predicate;
}

export interface BuildOptions {
  /** total_goals_over / corners_over threshold. team_total_goals threshold. */
  threshold?: number;
  /** team_total_goals: which side. */
  team?: "home" | "away";
}

interface FixtureLike {
  fixtureId: string;
  homeTeam: string;
  awayTeam: string;
}

function cmp(a: number, op: Comparison, b: number): boolean {
  switch (op) {
    case ">":
      return a > b;
    case ">=":
      return a >= b;
    case "==":
      return a === b;
    case "<":
      return a < b;
    case "<=":
      return a <= b;
  }
}

const YES_NO: Outcome[] = [
  { id: "yes", label: "Yes" },
  { id: "no", label: "No" },
];

// ── Template builders ───────────────────────────────────────────────────────

export function buildMarketSpec(
  template: MarketTemplate,
  fixture: FixtureLike,
  opts: BuildOptions = {},
): MarketSpec {
  const fid = fixture.fixtureId;
  const homeGoals = statKey(BASE_KEY.P1_GOALS, PERIOD.FULL_MATCH);
  const awayGoals = statKey(BASE_KEY.P2_GOALS, PERIOD.FULL_MATCH);
  const homeCorners = statKey(BASE_KEY.P1_CORNERS, PERIOD.FULL_MATCH);
  const awayCorners = statKey(BASE_KEY.P2_CORNERS, PERIOD.FULL_MATCH);

  switch (template) {
    case "match_result": {
      const predicate: Predicate = {
        type: template,
        fixtureId: fid,
        statRefs: [homeGoals, awayGoals],
        combinator: "subtract",
        comparison: ">",
        threshold: 0,
        period: "full_time",
        winnerMapping: {
          home: "full_time.home_goals > full_time.away_goals",
          draw: "full_time.home_goals == full_time.away_goals",
          away: "full_time.home_goals < full_time.away_goals",
        },
        canonicalString: "full_time.home_goals ? full_time.away_goals",
      };
      return {
        template,
        title: "Match result",
        ruleText: `Who wins ${fixture.homeTeam} vs ${fixture.awayTeam} at full time? Draw includes 90' result only.`,
        outcomes: [
          { id: "home", label: `${fixture.homeTeam} win` },
          { id: "draw", label: "Draw" },
          { id: "away", label: `${fixture.awayTeam} win` },
        ],
        predicate,
      };
    }

    case "total_goals_over": {
      const threshold = opts.threshold ?? 2.5;
      const predicate: Predicate = {
        type: template,
        fixtureId: fid,
        statRefs: [homeGoals, awayGoals],
        combinator: "add",
        comparison: ">",
        threshold,
        period: "full_time",
        winnerMapping: {
          yes: `full_time.home_goals + full_time.away_goals > ${threshold}`,
          no: `full_time.home_goals + full_time.away_goals <= ${threshold}`,
        },
        canonicalString: `full_time.home_goals + full_time.away_goals > ${threshold}`,
      };
      return {
        template,
        title: `Over ${threshold} total goals`,
        ruleText: `Will the match have more than ${threshold} total goals at full time?`,
        outcomes: YES_NO,
        predicate,
      };
    }

    case "team_total_goals": {
      const threshold = opts.threshold ?? 2;
      const side = opts.team ?? "home";
      const ref = side === "home" ? homeGoals : awayGoals;
      const teamName = side === "home" ? fixture.homeTeam : fixture.awayTeam;
      const predicate: Predicate = {
        type: template,
        fixtureId: fid,
        statRefs: [ref],
        combinator: "single",
        comparison: ">=",
        threshold,
        period: "full_time",
        winnerMapping: {
          yes: `full_time.${side}_goals >= ${threshold}`,
          no: `full_time.${side}_goals < ${threshold}`,
        },
        canonicalString: `full_time.${side}_goals >= ${threshold}`,
      };
      return {
        template,
        title: `${teamName} ${threshold}+ goals`,
        ruleText: `Will ${teamName} score at least ${threshold} goals at full time?`,
        outcomes: YES_NO,
        predicate,
      };
    }

    case "both_teams_to_score": {
      const predicate: Predicate = {
        type: template,
        fixtureId: fid,
        statRefs: [homeGoals, awayGoals],
        combinator: "single",
        comparison: ">",
        threshold: 0,
        period: "full_time",
        winnerMapping: {
          yes: "full_time.home_goals > 0 AND full_time.away_goals > 0",
          no: "full_time.home_goals == 0 OR full_time.away_goals == 0",
        },
        canonicalString: "full_time.home_goals > 0 AND full_time.away_goals > 0",
      };
      return {
        template,
        title: "Both teams to score",
        ruleText: "Will both teams score at least one goal at full time?",
        outcomes: YES_NO,
        predicate,
      };
    }

    case "corners_over": {
      const threshold = opts.threshold ?? 10.5;
      const predicate: Predicate = {
        type: template,
        fixtureId: fid,
        statRefs: [homeCorners, awayCorners],
        combinator: "add",
        comparison: ">",
        threshold,
        period: "full_time",
        winnerMapping: {
          yes: `full_time.home_corners + full_time.away_corners > ${threshold}`,
          no: `full_time.home_corners + full_time.away_corners <= ${threshold}`,
        },
        canonicalString: `full_time.home_corners + full_time.away_corners > ${threshold}`,
      };
      return {
        template,
        title: `Over ${threshold} total corners`,
        ruleText: `Will there be more than ${threshold} total corners at full time?`,
        outcomes: YES_NO,
        predicate,
      };
    }
  }
}

// ── Resolution ────────────────────────────────────────────────────────────

export interface ResolveResult {
  winningOutcome: string;
  /** Human-label -> value, recorded on the receipt. */
  finalStats: Record<string, number>;
  /** Left / right hand side of the comparison for receipt display. */
  lhs: number;
  rhs: number;
  combinedExpression: string;
}

/**
 * Resolve a predicate against final match stats. Deterministic and pure.
 * Throws if the predicate type is unsupported (cannot be published).
 */
export function resolve(predicate: Predicate, src: StatSource): ResolveResult {
  const refs = predicate.statRefs;
  const stat1 = readStat(src, refs[0]);
  const stat2 = refs[1] !== undefined ? readStat(src, refs[1]) : undefined;

  const finalStats: Record<string, number> = {};
  for (const r of refs) finalStats[statKeyLabel(r)] = readStat(src, r);

  switch (predicate.type) {
    case "match_result": {
      const winningOutcome = stat1 > stat2! ? "home" : stat1 === stat2! ? "draw" : "away";
      return {
        winningOutcome,
        finalStats,
        lhs: stat1,
        rhs: stat2!,
        combinedExpression: `home ${stat1} : ${stat2} away`,
      };
    }
    case "both_teams_to_score": {
      const bts = stat1 > 0 && stat2! > 0;
      return {
        winningOutcome: bts ? "yes" : "no",
        finalStats,
        lhs: Math.min(stat1, stat2!),
        rhs: 0,
        combinedExpression: `home ${stat1} > 0 AND away ${stat2} > 0`,
      };
    }
    case "total_goals_over":
    case "corners_over": {
      const combined = stat1 + stat2!;
      const hit = cmp(combined, predicate.comparison, predicate.threshold);
      return {
        winningOutcome: hit ? "yes" : "no",
        finalStats,
        lhs: combined,
        rhs: predicate.threshold,
        combinedExpression: `${stat1} + ${stat2} = ${combined} ${predicate.comparison} ${predicate.threshold}`,
      };
    }
    case "team_total_goals": {
      const hit = cmp(stat1, predicate.comparison, predicate.threshold);
      return {
        winningOutcome: hit ? "yes" : "no",
        finalStats,
        lhs: stat1,
        rhs: predicate.threshold,
        combinedExpression: `${stat1} ${predicate.comparison} ${predicate.threshold}`,
      };
    }
  }
}

/** Guard used by the market factory: only known templates can be published. */
export function isSupportedTemplate(t: string): t is MarketTemplate {
  return [
    "match_result",
    "total_goals_over",
    "team_total_goals",
    "both_teams_to_score",
    "corners_over",
  ].includes(t);
}
