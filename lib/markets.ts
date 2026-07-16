// Market factory: turns a fixture into the standard World Cup market slate, each
// backed by an LMSR AMM (lib/amm.ts) with realistic starting prices and a
// synthetic price history so cards feel alive immediately.

import { createHash } from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import { USDC_UNIT } from "./config";
import { prices as ammPrices } from "./amm";
import { buildCustomPropSpec, buildMarketSpec, type BuildOptions, type CustomPropParams } from "./predicate";
import type { TriggerRule } from "./liveEngine";
import type { Fixture, GraphNodeKind, Market, MarketTemplate, MatchEvent, PricePoint } from "./types";

function graphKindForTemplate(t: MarketTemplate): GraphNodeKind {
  switch (t) {
    case "match_result":
      return "result";
    case "total_goals_over":
    case "team_total_goals":
    case "both_teams_to_score":
    case "first_to_score":
      return "goals";
    case "corners_over":
      return "corners";
    case "custom_prop":
      return "props";
    default:
      return "meso";
  }
}

function graphKindForRule(ruleName: string): GraphNodeKind {
  if (ruleName.startsWith("penalty")) return "penalties";
  if (ruleName.startsWith("corner") || ruleName === "next_corner") return "corners";
  if (ruleName.startsWith("var")) return "var";
  if (ruleName.includes("red") || ruleName.includes("card")) return "cards";
  if (ruleName.includes("goal") || ruleName === "next_goal" || ruleName === "danger_to_shot") return "goals";
  if (ruleName.startsWith("freekick")) return "next";
  return "next";
}

/** Deterministic, valid 32-byte address standing in for the market escrow PDA. */
export function deriveEscrowAddress(marketId: string): string {
  return new PublicKey(createHash("sha256").update(`escrow:${marketId}`).digest()).toBase58();
}

// Deterministic 0..1 pseudo-random from a string seed (stable across restarts).
function seededUnit(seed: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return () => {
    h = (Math.imul(h, 1103515245) + 12345) >>> 0;
    return h / 0xffffffff;
  };
}

interface TemplateConfig {
  template: MarketTemplate;
  opts?: BuildOptions;
  b: number; // LMSR liquidity
  targets: (rand: () => number) => number[]; // starting prices per outcome, sums to 1
}

// The standard auto-market slate applied to every fixture. Target prices are
// jittered per-fixture so no two matches look identical.
const SLATE: TemplateConfig[] = [
  {
    template: "match_result",
    b: 260,
    targets: (r) => {
      const home = 0.36 + r() * 0.22; // 0.36..0.58
      const away = 0.24 + r() * 0.2; // 0.24..0.44
      const draw = Math.max(0.12, 1 - home - away);
      return normalize([home, draw, away]);
    },
  },
  {
    template: "total_goals_over",
    opts: { threshold: 2.5 },
    b: 200,
    targets: (r) => {
      const yes = 0.42 + r() * 0.22;
      return [yes, 1 - yes];
    },
  },
  {
    template: "both_teams_to_score",
    b: 200,
    targets: (r) => {
      const yes = 0.46 + r() * 0.2;
      return [yes, 1 - yes];
    },
  },
  {
    template: "team_total_goals",
    opts: { team: "home", threshold: 2 },
    b: 180,
    targets: (r) => {
      const yes = 0.26 + r() * 0.18;
      return [yes, 1 - yes];
    },
  },
  {
    template: "corners_over",
    opts: { threshold: 10.5 },
    b: 180,
    targets: (r) => {
      const yes = 0.44 + r() * 0.16;
      return [yes, 1 - yes];
    },
  },
  {
    template: "first_to_score",
    b: 220,
    targets: (r) => {
      const home = 0.4 + r() * 0.18; // 0.40..0.58
      const away = 0.28 + r() * 0.16; // 0.28..0.44
      const none = Math.max(0.06, 1 - home - away);
      return normalize([home, away, none]);
    },
  },
];

function normalize(xs: number[]): number[] {
  const s = xs.reduce((a, x) => a + x, 0);
  return xs.map((x) => x / s);
}

/** q_i = b·ln(p_i) makes softmax(q/b) reproduce the target prices exactly. */
function qFromPrices(p: number[], b: number): number[] {
  return p.map((pi) => b * Math.log(Math.max(pi, 1e-4)));
}

/** Build a plausible price history that drifts to the current prices. */
function synthHistory(current: number[], b: number, createdAt: number, rand: () => number): PricePoint[] {
  const points = 18;
  const span = 22 * 3600; // ~22h of synthetic history
  // start from a slightly perturbed distribution, walk toward `current`
  const start = normalize(current.map((p) => Math.max(0.05, p + (rand() - 0.5) * 0.25)));
  const hist: PricePoint[] = [];
  for (let k = 0; k < points; k++) {
    const f = k / (points - 1);
    const p = normalize(current.map((c, i) => {
      const base = start[i] + (c - start[i]) * f;
      const noise = (rand() - 0.5) * 0.03 * (1 - f);
      return Math.max(0.02, base + noise);
    }));
    hist.push({ t: createdAt - Math.round(span * (1 - f)), p: toRec(current.length, p) });
  }
  return hist;
}

function toRec(_n: number, arr: number[]): Record<string, number> {
  // filled by caller with real outcome ids; placeholder keyed by index
  const rec: Record<string, number> = {};
  arr.forEach((v, i) => (rec[String(i)] = v));
  return rec;
}

export interface CreatedMarkets {
  markets: Market[];
}

export function createMarketsForFixture(fixture: Fixture, createdAt: number): CreatedMarkets {
  const markets: Market[] = [];

  for (const cfg of SLATE) {
    const spec = buildMarketSpec(cfg.template, fixture, cfg.opts);
    const marketId = `${fixture.fixtureId}-${cfg.template}`;
    const rand = seededUnit(marketId);

    const target = normalize(cfg.targets(rand));
    const b = cfg.b;
    const qArr = qFromPrices(target, b);
    const pNow = ammPrices(qArr, b);

    // Map index-keyed vectors onto real outcome ids.
    const q: Record<string, number> = {};
    spec.outcomes.forEach((o, i) => (q[o.id] = qArr[i]));

    const rawHist = synthHistory(pNow, b, createdAt, seededUnit(marketId + ":h"));
    const priceHistory: PricePoint[] = rawHist.map((pt) => {
      const p: Record<string, number> = {};
      spec.outcomes.forEach((o, i) => (p[o.id] = pt.p[String(i)]));
      return { t: pt.t, p };
    });

    // Deterministic starting volume so cards look active (base units).
    const volume = Math.round((5000 + rand() * 45000) * USDC_UNIT);

    markets.push({
      marketId,
      fixtureId: fixture.fixtureId,
      template: cfg.template,
      title: spec.title,
      ruleText: spec.ruleText,
      outcomes: spec.outcomes,
      predicate: spec.predicate,
      lockTime: fixture.kickoffTime,
      status: "open",
      kind: "fixed",
      graphNodeKind: graphKindForTemplate(cfg.template),
      q,
      b,
      volume,
      priceHistory,
      escrowAddress: deriveEscrowAddress(marketId),
      createdAt,
    });
  }

  return { markets };
}

/**
 * Mint a user-authored parametric prop / insurance market. Starts at 50/50
 * (the author immediately trades it to their conviction), zero synthetic
 * volume, and settles through the same proof-gated path as the fixed slate.
 */
export function createCustomPropMarket(
  fixture: Fixture,
  params: CustomPropParams,
  creator: string,
  createdAt: number,
): Market {
  const spec = buildCustomPropSpec(fixture, params);
  const hash = createHash("sha256")
    .update(`${fixture.fixtureId}|${spec.predicate.canonicalString}|${creator}`)
    .digest("hex")
    .slice(0, 8);
  const marketId = `custom-${fixture.fixtureId}-${hash}`;
  const b = 120;
  const target = [0.5, 0.5];
  const qArr = qFromPrices(target, b);
  const pNow = ammPrices(qArr, b);
  return {
    marketId,
    fixtureId: fixture.fixtureId,
    template: "custom_prop",
    title: spec.title,
    ruleText: spec.ruleText,
    outcomes: spec.outcomes,
    predicate: spec.predicate,
    lockTime: fixture.kickoffTime,
    status: "open",
    kind: "custom",
    graphNodeKind: "props",
    creator,
    q: { yes: qArr[0], no: qArr[1] },
    b,
    volume: 0,
    priceHistory: [{ t: createdAt, p: { yes: pNow[0], no: pNow[1] } }],
    escrowAddress: deriveEscrowAddress(marketId),
    createdAt,
  };
}

/**
 * Mint an ephemeral live micro-market from a trigger + the opening event.
 * Small LMSR `b` makes prices swing hard for drama; starts at the rule's prior.
 * Status starts "live" (tradable); the reducer locks it on the resolving event.
 */
export function createMicroMarket(
  fixture: Fixture,
  rule: TriggerRule,
  ev: MatchEvent,
  createdAt: number,
  opts?: { parentMarketId?: string; spawnedByEvent?: string },
): Market {
  const marketId = `micro-${fixture.fixtureId}-${rule.name}-${ev.seq}`;
  const b = 50;
  const outcomes = [
    { id: "yes", label: rule.outcomes.yes },
    { id: "no", label: rule.outcomes.no },
  ];
  const target = normalize([Math.max(0.05, rule.prior), Math.max(0.05, 1 - rule.prior)]);
  const qArr = qFromPrices(target, b);
  const pNow = ammPrices(qArr, b);

  const side = ev.participant === 2 ? fixture.awayTeam : ev.participant === 1 ? fixture.homeTeam : "";
  const title = rule.banner(side);

  return {
    marketId,
    fixtureId: fixture.fixtureId,
    title,
    ruleText: rule.question,
    outcomes,
    lockTime: fixture.kickoffTime,
    status: "live",
    kind: "micro",
    graphNodeKind: graphKindForRule(rule.name),
    parentMarketId: opts?.parentMarketId,
    spawnedByEvent: opts?.spawnedByEvent ?? `${ev.action}@${ev.seq}`,
    micro: {
      rule: rule.name,
      question: rule.question,
      participant: ev.participant,
      openedSeq: ev.seq,
      openedClockSec: ev.clockSec,
      deadlineClockSec: ev.clockSec + rule.windowSec,
      baselineStats: { ...ev.stats },
    },
    q: { yes: qArr[0], no: qArr[1] },
    b,
    volume: 0,
    priceHistory: [{ t: createdAt, p: { yes: pNow[0], no: pNow[1] } }],
    escrowAddress: deriveEscrowAddress(marketId),
    createdAt,
  };
}
