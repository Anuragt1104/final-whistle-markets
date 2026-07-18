/* eslint-disable no-console */
process.env.TXLINE_SOURCE = "replay";

import { RuntimeRegistry, replayDelayMs } from "../lib/runtime";
import { Store } from "../lib/store";
import { selectFeaturedFixture } from "../lib/fixtureSelection";
import type { FixtureDTO } from "../lib/dto";

let passed = 0;
let failed = 0;

function assert(name: string, condition: boolean, detail = "") {
  if (condition) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.error(`  ✗ ${name} ${detail}`);
  }
}

async function main() {
  console.log("\nRuntime isolation:");
  const live = new Store();
  const registry = new RuntimeRegistry(live);
  const liveFixtureIds = live.listFixtures().map((fixture) => fixture.fixtureId).sort();
  const liveSource = live.source.status().detail;

  const mexico = await registry.createReplay("viewer-a", "18192996");
  const argentina = await registry.createReplay("viewer-b", "18202701");
  await mexico.step(4);
  await argentina.step(9);

  assert("replay A owns Mexico-England", mexico.store.getFixture("18192996") !== undefined);
  assert("replay B owns Argentina-Egypt", argentina.store.getFixture("18202701") !== undefined);
  assert("replay cursors are independent", mexico.state().cursor === 4 && argentina.state().cursor === 9);
  assert(
    "live fixture inventory is unchanged",
    JSON.stringify(live.listFixtures().map((fixture) => fixture.fixtureId).sort()) === JSON.stringify(liveFixtureIds),
  );
  assert("live source is never replaced", live.source.status().detail === liveSource);
  const current = { fixtureId: "x", seq: 1, tsMs: 1_000, clockSec: 10, clockRunning: true, action: "x", participant: 0 as const, statusId: 2, stats: {} };
  const next = { ...current, seq: 2, tsMs: 61_000, clockSec: 70 };
  assert("replay preserves spacing with a ten-second quiet cap", replayDelayMs(current, next, 1) === 10_000 && replayDelayMs(current, next, 2) === 5_000);

  await mexico.reset("18193785");
  assert("reset affects only replay A", mexico.store.getFixture("18193785") !== undefined);
  assert("replay B remains on Argentina-Egypt", argentina.store.getFixture("18202701") !== undefined);
  const fixtureBase = { competition: "World Cup", competitionId: 72, homeTeamId: 1, awayTeamId: 2, status: "open", minute: 0, gameState: 1, gameStateLabel: "Scheduled", score: { home: 0, away: 0 }, corners: { home: 0, away: 0 }, yellowCards: { home: 0, away: 0 }, redCards: { home: 0, away: 0 }, txlineSource: "live" as const, lastSeq: 0, markets: [], totalVolume: 0 };
  const schedule = [
    { ...fixtureBase, fixtureId: "stale-open", homeTeam: "Tunisia", awayTeam: "Switzerland", kickoffTime: 1782424800, category: "upcoming" as const },
    { ...fixtureBase, fixtureId: "old", homeTeam: "Old", awayTeam: "Match", kickoffTime: 1784300000, category: "finished" as const },
    { ...fixtureBase, fixtureId: "18257865", homeTeam: "France", awayTeam: "England", kickoffTime: 1784408400, category: "upcoming" as const },
    { ...fixtureBase, fixtureId: "18257739", homeTeam: "Spain", awayTeam: "Argentina", kickoffTime: 1784487600, category: "upcoming" as const },
  ] satisfies FixtureDTO[];
  assert("France-England is the actual next fixture", selectFeaturedFixture(schedule, 1784400706)?.fixtureId === "18257865");
  assert("third-place kickoff is 02:30 IST", new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(1784408400 * 1000)) === "02:30");

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
