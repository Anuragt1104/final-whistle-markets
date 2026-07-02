/* eslint-disable no-console */
// Deterministic fairness/lifecycle tests for the live micro-market engine.
// Feeds hand-built MatchEvent[] through a fresh Store.ingestEvent and asserts,
// per trigger: opens on the trigger event, is tradable while open, LOCKS on the
// resolving event (a post-lock buy() throws — the fairness invariant), and
// settles to the expected outcome. Run: npm run test:micro

process.env.TXLINE_SOURCE = "replay"; // seed fixtures present, deterministic

import { getStore } from "../lib/store";
import type { MatchEvent } from "../lib/types";

let passed = 0;
let failed = 0;
function assert(name: string, cond: boolean, detail = "") {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.error(`  ✗ ${name} ${detail}`);
  }
}

const store = getStore();
const FID = "17588590"; // an upcoming seed fixture (markets open)
const WALLET = "MicroTester";

function ev(seq: number, clockSec: number, action: string, participant: 0 | 1 | 2, stats: Record<number, number>): MatchEvent {
  return { fixtureId: FID, seq, tsMs: 0, clockSec, clockRunning: true, action, participant, statusId: 4, gameState: 4, stats };
}
function microFor(rule: string) {
  return store.marketsForFixture(FID).find((m) => m.kind === "micro" && m.micro?.rule === rule);
}
function buyThrows(marketId: string): boolean {
  try {
    store.buy(marketId, WALLET, "yes", 10);
    return false;
  } catch {
    return true;
  }
}

// ── penalty → YES (scored) ───────────────────────────────────────────────────
console.log("\npenalty_scored (YES path):");
store.rewindFixture(FID);
store.ingestEvent(ev(10, 3900, "penalty", 1, { 1: 1, 2: 0 }));
{
  const m = microFor("penalty_scored");
  assert("penalty market opened", !!m);
  assert("market is tradable while open", !!m && store.isTradable(m));
  assert("can buy while open", !!m && !buyThrows(m.marketId));
  // resolving event: goal for the same side
  store.ingestEvent(ev(11, 3905, "goal", 1, { 1: 2, 2: 0 }));
  const m2 = microFor("penalty_scored");
  assert("market settled after goal", m2?.status === "settled");
  assert("resolved YES (penalty scored)", m2?.winningOutcome === "yes", `got ${m2?.winningOutcome}`);
  assert("FAIRNESS: buy after lock throws", !!m2 && buyThrows(m2.marketId));
}

// ── penalty → NO (missed: kick taken, no goal) ───────────────────────────────
console.log("\npenalty_scored (NO path):");
store.rewindFixture(FID);
store.ingestEvent(ev(20, 3900, "penalty", 2, { 1: 0, 2: 0 }));
{
  const m = microFor("penalty_scored");
  assert("penalty market opened (away)", !!m);
  // resolving event: a goal_kick (kick taken, saved) with NO goal increment
  store.ingestEvent(ev(21, 3908, "goal_kick", 1, { 1: 0, 2: 0 }));
  const m2 = microFor("penalty_scored");
  assert("settled NO (no goal)", m2?.status === "settled" && m2?.winningOutcome === "no", `got ${m2?.winningOutcome}`);
  assert("FAIRNESS: buy after lock throws", !!m2 && buyThrows(m2.marketId));
}

// ── danger_to_shot → YES (shot arrives) ──────────────────────────────────────
console.log("\ndanger_to_shot (YES on shot):");
store.rewindFixture(FID);
store.ingestEvent(ev(30, 1000, "high_danger_possession", 1, { 1: 0, 2: 0 }));
{
  const m = microFor("danger_to_shot");
  assert("danger market opened", !!m);
  store.ingestEvent(ev(31, 1004, "shot", 1, { 1: 0, 2: 0 }));
  const m2 = microFor("danger_to_shot");
  assert("settled YES on shot", m2?.status === "settled" && m2?.winningOutcome === "yes", `got ${m2?.winningOutcome}`);
}

// ── danger_to_shot → NO (possession cleared) ─────────────────────────────────
console.log("\ndanger_to_shot (NO on safe_possession):");
store.rewindFixture(FID);
store.ingestEvent(ev(40, 1000, "high_danger_possession", 1, { 1: 0, 2: 0 }));
store.ingestEvent(ev(41, 1005, "safe_possession", 2, { 1: 0, 2: 0 }));
{
  const m2 = microFor("danger_to_shot");
  assert("settled NO on safe_possession", m2?.status === "settled" && m2?.winningOutcome === "no", `got ${m2?.winningOutcome}`);
}

// ── deadline sweep → NO (window elapsed, quiet feed) ─────────────────────────
console.log("\ncorner_to_goal (NO via deadline sweep):");
store.rewindFixture(FID);
store.ingestEvent(ev(50, 2000, "corner", 1, { 1: 0, 2: 0 }));
{
  const m = microFor("corner_to_goal");
  assert("corner market opened", !!m);
  // an event well past the 45s window with no goal → timeout NO
  store.ingestEvent(ev(51, 2100, "throw_in", 2, { 1: 0, 2: 0 }));
  const m2 = microFor("corner_to_goal");
  assert("settled NO after window", m2?.status === "settled" && m2?.winningOutcome === "no", `got ${m2?.winningOutcome}`);
}

// ── window boundary: a goal AFTER the window must resolve NO ─────────────────
console.log("\ncorner_to_goal (late goal outside 45s window → NO):");
store.rewindFixture(FID);
store.ingestEvent(ev(45, 1800, "corner", 1, { 1: 0, 2: 0 }));
{
  const m = microFor("corner_to_goal");
  assert("corner market opened", !!m);
  // goal arrives 660s later — way outside the 45s window → must settle NO
  store.ingestEvent(ev(46, 2460, "goal", 1, { 1: 1, 2: 0 }));
  const m2 = microFor("corner_to_goal");
  assert("late goal resolves NO, not YES", m2?.status === "settled" && m2?.winningOutcome === "no", `got ${m2?.winningOutcome}`);
}

// ── window boundary: goal INSIDE the window resolves YES ─────────────────────
console.log("\ncorner_to_goal (goal inside 45s window → YES):");
store.rewindFixture(FID);
store.ingestEvent(ev(47, 3000, "corner", 2, { 1: 0, 2: 0 }));
store.ingestEvent(ev(48, 3030, "goal", 2, { 1: 0, 2: 1 })); // 30s later — inside window
{
  const m2 = microFor("corner_to_goal");
  assert("in-window goal resolves YES", m2?.status === "settled" && m2?.winningOutcome === "yes", `got ${m2?.winningOutcome}`);
}

// ── freekick_goal: only DANGEROUS free kicks open a market ───────────────────
console.log("\nfreekick_goal (routine free kick → no market):");
store.rewindFixture(FID);
store.ingestEvent(ev(70, 500, "free_kick", 1, { 1: 0, 2: 0 })); // midfield, no danger before
{
  const m = microFor("freekick_goal");
  assert("routine free kick does NOT open a market", !m);
}

console.log("\nfreekick_goal (danger → free kick → goal = YES):");
store.rewindFixture(FID);
store.ingestEvent(ev(71, 1000, "danger_possession", 1, { 1: 0, 2: 0 }));
store.ingestEvent(ev(72, 1012, "free_kick", 1, { 1: 0, 2: 0 })); // 12s after danger → opens
{
  const m = microFor("freekick_goal");
  assert("dangerous free kick opens a market", !!m);
  store.ingestEvent(ev(73, 1040, "goal", 1, { 1: 1, 2: 0 })); // 28s later — inside 60s window
  const m2 = microFor("freekick_goal");
  assert("goal inside window settles YES", m2?.status === "settled" && m2?.winningOutcome === "yes", `got ${m2?.winningOutcome}`);
}

console.log("\nfreekick_goal (danger → free kick → nothing = NO):");
store.rewindFixture(FID);
store.ingestEvent(ev(74, 2000, "high_danger_possession", 2, { 1: 0, 2: 0 }));
store.ingestEvent(ev(75, 2010, "free_kick", 2, { 1: 0, 2: 0 }));
store.ingestEvent(ev(76, 2100, "throw_in", 1, { 1: 0, 2: 0 })); // 90s later — past window
{
  const m2 = microFor("freekick_goal");
  assert("no goal in window settles NO", m2?.status === "settled" && m2?.winningOutcome === "no", `got ${m2?.winningOutcome}`);
}

// ── Seq dedupe: a stale/duplicate frame cannot re-open or mutate ─────────────
console.log("\nSeq monotonicity:");
store.rewindFixture(FID);
store.ingestEvent(ev(60, 2500, "penalty", 1, { 1: 0, 2: 0 }));
store.ingestEvent(ev(61, 2505, "goal", 1, { 1: 1, 2: 0 })); // locks+settles YES
{
  const before = microFor("penalty_scored")?.status;
  store.ingestEvent(ev(55, 2490, "penalty", 1, { 1: 0, 2: 0 })); // stale seq < watermark
  const after = store.marketsForFixture(FID).filter((m) => m.kind === "micro" && m.micro?.rule === "penalty_scored").length;
  assert("settled state unchanged by stale frame", before === "settled");
  assert("stale frame did not mint a duplicate micro", after === 1, `got ${after}`);
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);
