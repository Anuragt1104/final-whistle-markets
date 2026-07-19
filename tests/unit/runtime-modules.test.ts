import { describe, expect, it } from "vitest";
import { MarketCurator } from "@/lib/marketCurator";
import { buildMarketGraph } from "@/lib/marketGraph";
import { ScopedEventHub } from "@/lib/liveEvents";
import { projectCapturedTimeline } from "@/lib/timelineProjection";
import { RECORDED_DEVNET_EVIDENCE, recordedEvidencePipeline, replayReceiptPipeline, storedExplorerSignature } from "@/lib/settlementPresentation";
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

  it("projects technical TxLINE frames into truthful human events", () => {
    const frames: MatchEvent[] = [
      { fixtureId: "f", seq: 10, tsMs: 1, clockSec: 0, clockRunning: false, action: "status", participant: 0, statusId: 2, stats: { 1: 0, 2: 0 } },
      { fixtureId: "f", seq: 11, tsMs: 2, clockSec: 120, clockRunning: true, action: "goal", participant: 1, statusId: 2, stats: { 1: 0, 2: 0 } },
      { fixtureId: "f", seq: 12, tsMs: 3, clockSec: 120, clockRunning: true, action: "goal", participant: 1, statusId: 2, stats: { 1: 1, 2: 0 } },
      { fixtureId: "f", seq: 13, tsMs: 4, clockSec: 120, clockRunning: true, action: "goal", participant: 1, statusId: 2, stats: { 1: 1, 2: 0 } },
      { fixtureId: "f", seq: 14, tsMs: 5, clockSec: 0, clockRunning: false, action: "clock_adjustment", participant: 0, statusId: 5, stats: { 1: 1, 2: 0 } },
      { fixtureId: "f", seq: 15, tsMs: 6, clockSec: 0, clockRunning: false, action: "game_finalised", participant: 0, statusId: 100, stats: { 1: 1, 2: 0 } },
      { fixtureId: "f", seq: 16, tsMs: 7, clockSec: 0, clockRunning: false, action: "disconnected", participant: 0, statusId: 100, stats: { 1: 1, 2: 0 } },
    ];
    expect(projectCapturedTimeline(frames, {
      homeTeam: "Home", awayTeam: "Away", participant1IsHome: false,
    })).toEqual([
      { seq: 15, minute: null, label: "FULL TIME / PROOF READY", action: "game_finalised", participant: 0, score: { home: 0, away: 1 } },
      { seq: 12, minute: 2, label: "Away GOAL", action: "goal", participant: 2, score: { home: 0, away: 1 } },
    ]);
  });

  it("keeps recorded devnet CPI evidence distinct and explorer-safe", () => {
    expect(RECORDED_DEVNET_EVIDENCE.fixtureId).toBe("18193785");
    expect(RECORDED_DEVNET_EVIDENCE.fixtureName).toBe("USA v Belgium");
    expect(Object.values(RECORDED_DEVNET_EVIDENCE.transactions).every(storedExplorerSignature)).toBe(true);
    expect(recordedEvidencePipeline(RECORDED_DEVNET_EVIDENCE).map((stage) => [stage.id, stage.state])).toEqual([
      ["final_event", "recorded"],
      ["proven_stats", "recorded"],
      ["merkle_path", "recorded"],
      ["txoracle_cpi", "passed"],
      ["escrow_result", "passed"],
    ]);
  });

  it("stops the replay settlement pipeline at the first tampered proof stage", () => {
    const stages = replayReceiptPipeline({
      fixtureId: "18192996",
      txlineProofRef: "replay://scores/stat-validation?fixtureId=18192996&seq=1046&statKey=1",
      proofSource: "replay",
      verificationState: "replay_merkle_ok",
      validation: { statToProve: { period: 100 } },
    } as any, {
      ok: false,
      stage1StatToEvent: false,
      stage1Stat2ToEvent: null,
      stage2EventToSubtree: true,
      stage3SummaryToRoot: true,
      reconstructedRoot: "a",
      expectedRoot: "a",
    });
    expect(stages.map((stage) => [stage.id, stage.state])).toEqual([
      ["final_event", "passed"],
      ["proven_stats", "failed"],
      ["merkle_path", "pending"],
      ["txoracle_cpi", "pending"],
      ["escrow_result", "pending"],
    ]);
  });
});
