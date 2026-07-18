import { describe, expect, it } from "vitest";
import { MarketCurator } from "@/lib/marketCurator";
import { buildMarketGraph } from "@/lib/marketGraph";
import { ScopedEventHub } from "@/lib/liveEvents";
import type { Fixture, MatchEvent } from "@/lib/types";
import type { MarketSummaryDTO } from "@/lib/dto";

const fixture: Fixture = {
  fixtureId: "18257865", competitionId: 72, competition: "World Cup", homeTeamId: 1, homeTeam: "France", awayTeamId: 2,
  awayTeam: "England", kickoffTime: 1784408400, status: "live", txlineSource: "live", minute: 88, gameState: 4,
  gameStateLabel: "Second half", score: { home: 1, away: 1 }, corners: { home: 4, away: 4 }, yellowCards: { home: 1, away: 1 },
  redCards: { home: 0, away: 0 }, lastSeq: 4,
};
const event: MatchEvent = { fixtureId: fixture.fixtureId, seq: 4, tsMs: 4_000, clockSec: 5280, clockRunning: true, action: "corner", participant: 1, statusId: 4, gameState: 4, stats: { 1: 1, 2: 1 } };

describe("runtime modules", () => {
  it("curates at most four fully auditable markets", () => {
    const decision = new MarketCurator().decide({ fixture, event, recent: [], activeRuleNames: [], coverage: 1, news: [] });
    expect(decision.openNow.length).toBeLessThanOrEqual(4);
    expect(decision.candidates[0].score).toBeCloseTo(Object.values(decision.candidates[0].breakdown).reduce((a, b) => a + b, 0));
  });

  it("builds an unbounded causal DAG", () => {
    const markets = Array.from({ length: 14 }, (_, index): MarketSummaryDTO => ({
      marketId: `m${index}`, title: `${index}`, status: "live", outcomes: [{ id: "yes", label: "Yes" }], prices: { yes: .5 },
      volume: 0, revision: 0, liquidityDepth: 0, change: { yes: 0 }, tradable: true, kind: "micro",
      parentMarketId: index ? `m${index - 1}` : undefined,
    }));
    expect(buildMarketGraph("f", markets, "m13").nodes.find((node) => node.id === "m13")?.depth).toBe(14);
  });

  it("coalesces low-value event frames", async () => {
    const hub = new ScopedEventHub(8, 5); const events: number[] = [];
    hub.subscribe("live", (item) => events.push(item.seq ?? 0));
    hub.publish("live", { topic: "scoreboard", fixtureId: "f", seq: 1, material: false });
    hub.publish("live", { topic: "scoreboard", fixtureId: "f", seq: 2, material: false });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(events).toEqual([2]);
  });
});
