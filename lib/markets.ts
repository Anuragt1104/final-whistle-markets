// Market factory: turns a fixture into the standard slate of World Cup markets
// and seeds initial liquidity so implied probabilities are meaningful on day one.

import { createHash } from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import { USDC_UNIT } from "./config";
import { buildMarketSpec, type BuildOptions } from "./predicate";
import type { Fixture, Market, MarketTemplate, Position } from "./types";

/** Demo "house" liquidity provider — seeds pools so markets aren't degenerate. */
export const HOUSE_WALLET = new PublicKey(
  createHash("sha256").update("final-whistle-house").digest(),
).toBase58();

/** Deterministic, valid 32-byte address standing in for the market escrow PDA. */
export function deriveEscrowAddress(marketId: string): string {
  return new PublicKey(createHash("sha256").update(`escrow:${marketId}`).digest()).toBase58();
}

interface TemplateConfig {
  template: MarketTemplate;
  opts?: BuildOptions;
  /** Initial house liquidity per outcome id, in whole mock-USDC. */
  seed: Record<string, number>;
}

// The standard auto-market slate applied to every fixture.
const SLATE: TemplateConfig[] = [
  { template: "match_result", seed: { home: 1200, draw: 650, away: 900 } },
  { template: "total_goals_over", opts: { threshold: 2.5 }, seed: { yes: 950, no: 720 } },
  { template: "both_teams_to_score", seed: { yes: 880, no: 540 } },
  { template: "team_total_goals", opts: { team: "home", threshold: 2 }, seed: { yes: 430, no: 760 } },
  { template: "corners_over", opts: { threshold: 10.5 }, seed: { yes: 610, no: 610 } },
];

export interface CreatedMarkets {
  markets: Market[];
  seedPositions: Position[];
}

export function createMarketsForFixture(fixture: Fixture, createdAt: number): CreatedMarkets {
  const markets: Market[] = [];
  const seedPositions: Position[] = [];

  SLATE.forEach((cfg, i) => {
    const spec = buildMarketSpec(cfg.template, fixture, cfg.opts);
    const marketId = `${fixture.fixtureId}-${cfg.template}`;
    const escrowAddress = deriveEscrowAddress(marketId);

    const pools: Record<string, number> = {};
    for (const o of spec.outcomes) pools[o.id] = 0;

    // Seed house liquidity as real positions so pool == sum(positions).
    for (const [outcomeId, whole] of Object.entries(cfg.seed)) {
      if (pools[outcomeId] === undefined) continue;
      const amount = whole * USDC_UNIT;
      pools[outcomeId] += amount;
      seedPositions.push({
        positionId: `${marketId}-seed-${outcomeId}`,
        marketId,
        fixtureId: fixture.fixtureId,
        wallet: HOUSE_WALLET,
        outcome: outcomeId,
        amount,
        createdAt,
        claimStatus: "open",
      });
    }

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
      pools,
      escrowAddress,
      createdAt,
    });
  });

  return { markets, seedPositions };
}
