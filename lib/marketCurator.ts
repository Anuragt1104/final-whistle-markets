import type { Fixture, MatchEvent } from "./types";

export interface NewsSignal {
  id: string;
  source: string;
  title: string;
  url: string;
  publishedAt: number;
  teams: string[];
  tags: string[];
  /** Deterministic sentiment/relevance direction in [-1, 1]. */
  score: number;
}

export interface MarketContext {
  phase: "pre" | "first_half" | "half_time" | "second_half" | "extra_time" | "shootout" | "final" | "paused";
  phaseScore: number;
  intensity: number;
  tension: number;
  resolvability: number;
  news: number;
  eventRates: { sec30: number; sec120: number; sec300: number };
}

export interface MarketCandidate {
  ruleName: string;
  score: number;
  breakdown: { phase: number; intensity: number; tension: number; resolvability: number; news: number; penalty: number };
  newsPriorAdjustment: number;
  eligible: boolean;
  reason: string;
}

export interface CuratorDecision {
  context: MarketContext;
  candidates: MarketCandidate[];
  openNow: MarketCandidate[];
  upcoming: MarketCandidate[];
}

export interface CuratorInput {
  fixture: Fixture;
  event: MatchEvent;
  recent: MatchEvent[];
  activeRuleNames: string[];
  coverage: number;
  news: NewsSignal[];
}

const RULE_ACTIONS: Record<string, string[]> = {
  penalty_scored: ["penalty"],
  var_overturn: ["var"],
  next_goal: ["goal"],
  next_corner: ["corner"],
  corner_to_goal: ["corner"],
  danger_to_shot: ["high_danger_possession"],
  freekick_goal: ["free_kick"],
  red_card_reaction: ["red_card", "sending_off"],
};

const MATERIAL_WEIGHT: Record<string, number> = {
  goal: 1, penalty: 1, var: 0.9, red_card: 0.9, sending_off: 0.9,
  shot: 0.65, high_danger_possession: 0.55, danger_possession: 0.4,
  corner: 0.35, yellow_card: 0.3, free_kick: 0.2,
};

function clamp(value: number, min = 0, max = 1) { return Math.max(min, Math.min(max, value)); }

export class MarketCurator {
  phaseLabel(event: MatchEvent) {
    if (event.action === "hydration_break") return "HYDRATION BREAK";
    if (!event.clockRunning && (event.action === "match_paused" || event.action === "stoppage" || event.action === "paused")) return "MATCH PAUSED";
    return this.phase(event) === "half_time" ? "HALF TIME" : this.phase(event).replaceAll("_", " ").toUpperCase();
  }

  private phase(event: MatchEvent): MarketContext["phase"] {
    if (event.action === "game_finalised" || event.statusId === 5 || event.statusId === 100) return "final";
    if (event.action === "penalty_shootout" || event.gameState === 9) return "shootout";
    if (event.gameState === 6 || event.gameState === 7 || event.gameState === 8 || event.clockSec > 90 * 60) return "extra_time";
    if (event.action === "halftime_finalised" || event.gameState === 3 || event.statusId === 3) return "half_time";
    if (!event.clockRunning && ["match_paused", "stoppage", "paused", "hydration_break"].includes(event.action)) return "paused";
    if (event.statusId <= 0 || event.gameState === 1) return "pre";
    return event.clockSec < 45 * 60 ? "first_half" : "second_half";
  }

  private eventRate(event: MatchEvent, recent: MatchEvent[], seconds: number) {
    let weighted = MATERIAL_WEIGHT[event.action] ?? 0;
    for (const item of recent) {
      const age = event.clockSec - item.clockSec;
      if (age < 0 || age > seconds) continue;
      weighted += (MATERIAL_WEIGHT[item.action] ?? 0) * (1 - age / Math.max(1, seconds));
    }
    return clamp(weighted / Math.max(1, seconds / 30));
  }

  decide(input: CuratorInput): CuratorDecision {
    const { fixture, event, recent } = input;
    const phase = this.phase(event);
    const minute = event.clockSec / 60;
    const rates = {
      sec30: this.eventRate(event, recent, 30),
      sec120: this.eventRate(event, recent, 120),
      sec300: this.eventRate(event, recent, 300),
    };
    const intensity = clamp(rates.sec30 * 0.5 + rates.sec120 * 0.3 + rates.sec300 * 0.2);
    const closeScore = Math.abs(fixture.score.home - fixture.score.away) <= 1 ? 1 : 0.25;
    const timePressure = phase === "extra_time" || phase === "shootout" ? 1 : clamp((minute - 55) / 35);
    const tension = clamp(closeScore * 0.65 + timePressure * 0.35);
    const phaseScore = phase === "shootout" || phase === "extra_time" ? 1
      : phase === "second_half" ? clamp(0.55 + minute / 200)
        : phase === "half_time" || phase === "paused" ? 0.7
          : phase === "first_half" ? 0.45 : phase === "pre" ? 0.25 : 0;
    const freshNews = input.news.filter((signal) => Date.now() - signal.publishedAt < 6 * 60 * 60 * 1000);
    const news = clamp(freshNews.reduce((sum, signal) => sum + Math.abs(signal.score), 0) / 3);
    const resolvability = clamp(input.coverage);
    const context: MarketContext = { phase, phaseScore, intensity, tension, resolvability, news, eventRates: rates };
    const newsPriorAdjustment = clamp(
      freshNews.reduce((sum, signal) => sum + signal.score, 0) * 0.025,
      -0.05,
      0.05,
    );

    const candidates = Object.entries(RULE_ACTIONS).map(([ruleName, actions]) => {
      const duplicate = input.activeRuleNames.includes(ruleName);
      const eligible = actions.includes(event.action) && !duplicate && resolvability >= 0.5 && phase !== "final" && input.activeRuleNames.length < 4;
      const penalty = duplicate ? -0.3 : resolvability < 0.5 ? -0.5 : phase === "final" ? -1 : 0;
      const breakdown = {
        phase: 0.3 * phaseScore,
        intensity: 0.25 * intensity,
        tension: 0.2 * tension,
        resolvability: 0.15 * resolvability,
        news: 0.1 * news,
        penalty,
      };
      const score = Object.values(breakdown).reduce((sum, value) => sum + value, 0);
      return {
        ruleName,
        score,
        breakdown,
        newsPriorAdjustment,
        eligible,
        reason: eligible ? `${this.phaseLabel(event)} / ${event.action}` : duplicate ? "duplicate active rule" : resolvability < 0.5 ? "insufficient feed coverage" : "waiting for trigger",
      } satisfies MarketCandidate;
    }).sort((a, b) => b.score - a.score || a.ruleName.localeCompare(b.ruleName));

    const slots = Math.max(0, 4 - input.activeRuleNames.length);
    const openNow = candidates.filter((candidate) => candidate.eligible).slice(0, slots);
    return { context, candidates, openNow, upcoming: candidates.filter((candidate) => !openNow.includes(candidate)).slice(0, 8) };
  }
}
