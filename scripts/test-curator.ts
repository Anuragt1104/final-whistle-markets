/* eslint-disable no-console */
import { MarketCurator } from "../lib/marketCurator";
import type { Fixture, MatchEvent } from "../lib/types";

const fixture: Fixture = {
  fixtureId: "18257865", competitionId: 72, competition: "World Cup", homeTeamId: 1, homeTeam: "France",
  awayTeamId: 2, awayTeam: "England", kickoffTime: 1, status: "live", txlineSource: "live", minute: 88,
  gameState: 4, gameStateLabel: "Second half", score: { home: 1, away: 1 }, corners: { home: 4, away: 4 },
  yellowCards: { home: 2, away: 1 }, redCards: { home: 0, away: 0 }, lastSeq: 20,
};
const event = (seq: number, clockSec: number, action: string): MatchEvent => ({
  fixtureId: fixture.fixtureId, seq, tsMs: seq * 1000, clockSec, clockRunning: true, action,
  participant: 1, statusId: 4, gameState: 4, stats: { 1: 1, 2: 1, 3: 2, 4: 1, 5: 0, 6: 0, 7: 4, 8: 4 },
});

let passed = 0; let failed = 0;
function assert(name: string, value: boolean) { if (value) { passed++; console.log(`  ✓ ${name}`); } else { failed++; console.error(`  ✗ ${name}`); } }

console.log("\nMarket curator:");
const curator = new MarketCurator();
const quiet = curator.decide({ fixture: { ...fixture, minute: 12, score: { home: 0, away: 0 } }, event: event(1, 720, "possession"), recent: [], activeRuleNames: [], coverage: 1, news: [] });
const tense = curator.decide({
  fixture, event: event(20, 5280, "high_danger_possession"),
  recent: [event(19, 5260, "shot"), event(18, 5220, "corner"), event(17, 5180, "danger_possession")],
  activeRuleNames: [], coverage: 1,
  news: [{ id: "n1", source: "BBC Sport", title: "France late injury concern", url: "https://example.test/n1", publishedAt: Date.now(), teams: ["France"], tags: ["injury"], score: -1 }],
});
assert("late tied match has more tension", tense.context.tension > quiet.context.tension);
assert("decision exposes weighted breakdown", tense.candidates.every((candidate) => Math.abs(candidate.score - Object.values(candidate.breakdown).reduce((a, b) => a + b, 0)) < 0.0001));
assert("frontier is capped at four", tense.openNow.length <= 4);
assert("news prior adjustment is bounded", tense.candidates.every((candidate) => Math.abs(candidate.newsPriorAdjustment) <= 0.05));
const degraded = curator.decide({ fixture, event: event(21, 5300, "corner"), recent: [], activeRuleNames: [], coverage: 0.2, news: [] });
assert("insufficient coverage opens nothing", degraded.openNow.length === 0);
assert("generic pause is not mislabeled hydration", curator.phaseLabel({ ...event(22, 5310, "match_paused"), clockRunning: false }) === "MATCH PAUSED");
assert("explicit hydration action is labeled", curator.phaseLabel({ ...event(23, 5320, "hydration_break"), clockRunning: false }) === "HYDRATION BREAK");
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
