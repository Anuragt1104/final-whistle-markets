// Market factory: turns a fixture into the standard World Cup market slate, each
// backed by an LMSR AMM (lib/amm.ts) with realistic starting prices and a
// synthetic price history so cards feel alive immediately.

import { createHash } from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import { USDC_UNIT } from "./config";
import { prices as ammPrices } from "./amm";
import { buildCustomPropSpec, buildMarketSpec, type BuildOptions, type CustomPropParams } from "./predicate";
import type { TriggerRule } from "./liveEngine";
import type { Fixture, GraphNodeKind, Market, MarketTemplate, MatchEvent, PricePoint, PricingSource } from "./types";
import type { OddsSnapshot } from "./txline/source";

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

// Opening targets: labeled model priors (NOT random "odds"). StablePrice
// overrides are applied via applyOddsToMarkets when a snapshot is available.
const SLATE: TemplateConfig[] = [
  {
    template: "match_result",
    b: 260,
    targets: () => normalize([0.4, 0.28, 0.32]),
  },
  {
    template: "total_goals_over",
    opts: { threshold: 2.5 },
    b: 200,
    targets: () => normalize([0.52, 0.48]),
  },
  {
    template: "both_teams_to_score",
    b: 200,
    targets: () => normalize([0.55, 0.45]),
  },
  {
    template: "team_total_goals",
    opts: { team: "home", threshold: 2 },
    b: 180,
    targets: () => normalize([0.35, 0.65]),
  },
  {
    template: "corners_over",
    opts: { threshold: 10.5 },
    b: 180,
    targets: () => normalize([0.5, 0.5]),
  },
  {
    template: "first_to_score",
    b: 220,
    targets: () => normalize([0.45, 0.4, 0.15]),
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

    // Seeded liquidity depth only — not real traded volume.
    const liquidityDepth = Math.round((5000 + rand() * 45000) * USDC_UNIT);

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
      tradedVolume: 0,
      liquidityDepth,
      volume: 0,
      pricingSource: "model_prior",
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
    tradedVolume: 0,
    liquidityDepth: 0,
    volume: 0,
    pricingSource: "neutral",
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
    tradedVolume: 0,
    liquidityDepth: 0,
    volume: 0,
    pricingSource: "neutral",
    priceHistory: [{ t: createdAt, p: { yes: pNow[0], no: pNow[1] } }],
    escrowAddress: deriveEscrowAddress(marketId),
    createdAt,
  };
}

/**
 * Re-seed LMSR opening q from TxLINE StablePrice (or labeled model prior).
 * Does not mutate traded volume. Live StablePrice updates should call
 * `setReferencePrices` instead to avoid silently moving the ledger.
 */
export function applyOddsToMarkets(markets: Market[], odds: OddsSnapshot): void {
  const source: PricingSource =
    odds.source === "stableprice" ? "stableprice" : odds.source === "neutral" ? "neutral" : "model_prior";
  for (const m of markets) {
    if (m.template === "match_result" && odds.matchResult) {
      let { home, draw, away } = odds.matchResult;
      if (!odds.participant1IsHome) {
        const tmp = home;
        home = away;
        away = tmp;
      }
      const target = normalize([home, draw, away]);
      const qArr = qFromPrices(target, m.b);
      m.outcomes.forEach((o, i) => (m.q[o.id] = qArr[i]));
      m.pricingSource = source;
      m.referencePrices = { home, draw, away };
      const p = ammPrices(qArr, m.b);
      m.priceHistory = [
        {
          t: Math.floor(Date.now() / 1000),
          p: Object.fromEntries(m.outcomes.map((o, i) => [o.id, p[i]])),
          source: "exchange",
        },
      ];
    }
    if (m.template === "total_goals_over" && odds.over25) {
      const target = normalize([odds.over25.over, odds.over25.under]);
      const qArr = qFromPrices(target, m.b);
      m.q.yes = qArr[0];
      m.q.no = qArr[1];
      m.pricingSource = source;
      m.referencePrices = { yes: odds.over25.over, no: odds.over25.under };
    }
  }
}

/** Display-only reference marker — never mutates LMSR q / holdings. */
export function setReferencePrices(
  market: Market,
  prices: Record<string, number>,
  source: PricingSource = "stableprice",
) {
  market.referencePrices = { ...prices };
  market.pricingSource = market.pricingSource ?? source;
  market.priceHistory.push({
    t: Math.floor(Date.now() / 1000),
    p: { ...prices },
    source: "reference",
  });
  if (market.priceHistory.length > 80) market.priceHistory.shift();
}
