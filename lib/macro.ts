// Macro (tournament-season) market factory — long-duration identity markets.

import { createHash } from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import { prices as ammPrices } from "./amm";
import type { Fixture, Market, Outcome } from "./types";

function escrow(marketId: string): string {
  return new PublicKey(createHash("sha256").update(`escrow:${marketId}`).digest()).toBase58();
}

function qFromPrices(p: number[], b: number): number[] {
  return p.map((pi) => b * Math.log(Math.max(pi, 1e-4)));
}

function normalize(xs: number[]): number[] {
  const s = xs.reduce((a, x) => a + x, 0);
  return xs.map((x) => x / s);
}

/** Unique teams across fixtures, sorted. */
export function uniqueTeams(fixtures: Fixture[]): { id: number; name: string }[] {
  const map = new Map<number, string>();
  for (const f of fixtures) {
    map.set(f.homeTeamId, f.homeTeam);
    map.set(f.awayTeamId, f.awayTeam);
  }
  return [...map.entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Seed tournament-level markets: multi-outcome WC Winner + a few "make the final"
 * binaries. These stay open for the season; demo settlement is via settleMacro().
 */
export function createMacroMarkets(fixtures: Fixture[], createdAt: number): Market[] {
  const teams = uniqueTeams(fixtures);
  if (teams.length < 2) return [];
  const out: Market[] = [];

  // ── World Cup Winner (multi-outcome) ────────────────────────────────────
  {
    const marketId = "macro-wc-winner";
    const outcomes: Outcome[] = teams.map((t) => ({
      id: `team-${t.id}`,
      label: t.name,
    }));
    const b = 400;
    // Favorites get slightly higher prior; rest share the remainder.
    const favorites = new Set(
      teams
        .slice()
        .sort((a, b) => a.name.length - b.name.length) // stable-ish jitter
        .slice(0, Math.min(4, teams.length))
        .map((t) => t.id),
    );
    const raw = teams.map((t) => (favorites.has(t.id) ? 0.18 : 0.08));
    const target = normalize(raw);
    const qArr = qFromPrices(target, b);
    const pNow = ammPrices(qArr, b);
    const q: Record<string, number> = {};
    const p: Record<string, number> = {};
    outcomes.forEach((o, i) => {
      q[o.id] = qArr[i];
      p[o.id] = pNow[i];
    });
    out.push({
      marketId,
      fixtureId: "tournament",
      template: "tournament_winner",
      title: "World Cup Winner",
      ruleText:
        "Which nation lifts the trophy? Season-long market — settles when the final whistle blows on the tournament (demo: keeper can declare).",
      outcomes,
      lockTime: createdAt + 90 * 86400,
      status: "open",
      kind: "macro",
      q,
      b,
      tradedVolume: 0,
      liquidityDepth: Math.round(120_000 * 1_000_000),
      volume: 0,
      pricingSource: "synthetic_seed",
      priceHistory: [{ t: createdAt, p }],
      escrowAddress: escrow(marketId),
      createdAt,
    });
  }

  // ── Make the Final (binary) for top-named teams ─────────────────────────
  const finalists = teams.slice(0, Math.min(6, teams.length));
  for (const t of finalists) {
    const marketId = `macro-final-${t.id}`;
    const b = 220;
    const yes = 0.22 + (t.name.length % 5) * 0.03;
    const target = [yes, 1 - yes];
    const qArr = qFromPrices(target, b);
    const pNow = ammPrices(qArr, b);
    out.push({
      marketId,
      fixtureId: "tournament",
      template: "make_final",
      title: `${t.name} make the Final`,
      ruleText: `Will ${t.name} reach the World Cup Final? Settles at the end of the semi-finals.`,
      outcomes: [
        { id: "yes", label: "Yes" },
        { id: "no", label: "No" },
      ],
      lockTime: createdAt + 80 * 86400,
      status: "open",
      kind: "macro",
      q: { yes: qArr[0], no: qArr[1] },
      b,
      tradedVolume: 0,
      liquidityDepth: Math.round(25_000 * 1_000_000),
      volume: 0,
      pricingSource: "synthetic_seed",
      priceHistory: [{ t: createdAt, p: { yes: pNow[0], no: pNow[1] } }],
      escrowAddress: escrow(marketId),
      createdAt,
    });
  }

  return out;
}
