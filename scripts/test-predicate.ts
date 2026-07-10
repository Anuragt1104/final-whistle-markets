/* eslint-disable no-console */
// Deterministic acceptance tests for the settlement core: predicate resolution,
// three-stage Merkle proofs, and the LMSR AMM. Run with `npm run test:predicate`.

import { buildCustomPropSpec, buildMarketSpec, resolve, validateCustomProp, VOID_OUTCOME } from "../lib/predicate";
import { BASE_KEY, PERIOD, statKey, type StatSource } from "../lib/stats";
import { generateProof, verifyValidation } from "../lib/merkle";
import { prices, tradeCost, sharesForBudget } from "../lib/amm";
import { SEED_FIXTURES } from "../lib/seed/fixtures";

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

function finalStatSource(fixtureId: string): StatSource {
  const f = SEED_FIXTURES.find((s) => s.fixtureId === fixtureId)!;
  const last = f.timeline[f.timeline.length - 1];
  return {
    score: last.score,
    corners: last.corners,
    yellowCards: last.yellowCards,
    redCards: last.redCards,
  };
}

const fx = (id: string) => SEED_FIXTURES.find((s) => s.fixtureId === id)!;

// ── Predicate resolution per fixture ─────────────────────────────────────────
interface Expect {
  match_result: string;
  total_goals_over: string;
  both_teams_to_score: string;
  team_total_goals: string; // home 2+
  corners_over: string;
}

const EXPECTATIONS: Record<string, Expect> = {
  // Brazil 3-2 Argentina, corners 6+5=11
  "17588227": { match_result: "home", total_goals_over: "yes", both_teams_to_score: "yes", team_total_goals: "yes", corners_over: "yes" },
  // France 1-0 Germany, corners 7+6=13
  "17588301": { match_result: "home", total_goals_over: "no", both_teams_to_score: "no", team_total_goals: "no", corners_over: "yes" },
  // Spain 2-2 Portugal, corners 6+6=12
  "17588355": { match_result: "draw", total_goals_over: "yes", both_teams_to_score: "yes", team_total_goals: "yes", corners_over: "yes" },
  // USA 2-1 Mexico, corners 9+6=15
  "17588478": { match_result: "home", total_goals_over: "yes", both_teams_to_score: "yes", team_total_goals: "yes", corners_over: "yes" },
  // Japan 1-2 Croatia, corners 4+6=10 (not > 10.5)
  "17588522": { match_result: "away", total_goals_over: "yes", both_teams_to_score: "yes", team_total_goals: "no", corners_over: "no" },
  // England 2-0 Netherlands, corners 8+5=13
  "17588590": { match_result: "home", total_goals_over: "no", both_teams_to_score: "no", team_total_goals: "yes", corners_over: "yes" },
};

console.log("\nPredicate resolution:");
for (const [fid, exp] of Object.entries(EXPECTATIONS)) {
  const src = finalStatSource(fid);
  const f = fx(fid);
  const name = `${f.homeTeam} ${src.score.home}-${src.score.away} ${f.awayTeam}`;

  const mr = resolve(buildMarketSpec("match_result", f).predicate, src);
  assert(`${name} · match_result → ${exp.match_result}`, mr.winningOutcome === exp.match_result, `got ${mr.winningOutcome}`);

  const tg = resolve(buildMarketSpec("total_goals_over", f, { threshold: 2.5 }).predicate, src);
  assert(`${name} · total>2.5 → ${exp.total_goals_over}`, tg.winningOutcome === exp.total_goals_over, `got ${tg.winningOutcome}`);

  const bts = resolve(buildMarketSpec("both_teams_to_score", f).predicate, src);
  assert(`${name} · BTTS → ${exp.both_teams_to_score}`, bts.winningOutcome === exp.both_teams_to_score, `got ${bts.winningOutcome}`);

  const tt = resolve(buildMarketSpec("team_total_goals", f, { team: "home", threshold: 2 }).predicate, src);
  assert(`${name} · home 2+ → ${exp.team_total_goals}`, tt.winningOutcome === exp.team_total_goals, `got ${tt.winningOutcome}`);

  const co = resolve(buildMarketSpec("corners_over", f, { threshold: 10.5 }).predicate, src);
  assert(`${name} · corners>10.5 → ${exp.corners_over}`, co.winningOutcome === exp.corners_over, `got ${co.winningOutcome}`);
}

// ── Boundary checks ──────────────────────────────────────────────────────────
console.log("\nBoundary checks:");
const two: StatSource = { score: { home: 1, away: 1 }, corners: { home: 0, away: 0 }, yellowCards: { home: 0, away: 0 }, redCards: { home: 0, away: 0 } };
const three: StatSource = { score: { home: 2, away: 1 }, corners: { home: 0, away: 0 }, yellowCards: { home: 0, away: 0 }, redCards: { home: 0, away: 0 } };
const fxa = fx("17588227");
assert("total>2.5 is NO at exactly 2 goals", resolve(buildMarketSpec("total_goals_over", fxa, { threshold: 2.5 }).predicate, two).winningOutcome === "no");
assert("total>2.5 is YES at 3 goals", resolve(buildMarketSpec("total_goals_over", fxa, { threshold: 2.5 }).predicate, three).winningOutcome === "yes");

// ── first_to_score ───────────────────────────────────────────────────────────
console.log("\nFirst to score:");
{
  const f = fx("17588227");
  const base = { corners: { home: 0, away: 0 }, yellowCards: { home: 0, away: 0 }, redCards: { home: 0, away: 0 } };
  const spec = buildMarketSpec("first_to_score", f);
  assert("has home/away/none outcomes", spec.outcomes.map((o) => o.id).join(",") === "home,away,none");

  const goalless: StatSource = { ...base, score: { home: 0, away: 0 } };
  assert("0-0 → none", resolve(spec.predicate, goalless).winningOutcome === "none");

  const homeOnly: StatSource = { ...base, score: { home: 2, away: 0 } };
  assert("2-0 → home (provable from final score)", resolve(spec.predicate, homeOnly).winningOutcome === "home");

  const awayOnly: StatSource = { ...base, score: { home: 0, away: 1 } };
  assert("0-1 → away", resolve(spec.predicate, awayOnly).winningOutcome === "away");

  const bothOrdered: StatSource = { ...base, score: { home: 2, away: 1 }, firstScorer: "away" };
  assert("2-1 with feed order 'away' → away", resolve(spec.predicate, bothOrdered).winningOutcome === "away");

  const bothUnknown: StatSource = { ...base, score: { home: 2, away: 1 } };
  assert("2-1 with unknown order → VOID (refund)", resolve(spec.predicate, bothUnknown).winningOutcome === VOID_OUTCOME);
}

// ── custom props ─────────────────────────────────────────────────────────────
console.log("\nCustom props:");
{
  const f = fx("17588227"); // Brazil 3-2 Argentina, corners 6+5=11
  const src = finalStatSource("17588227");

  const cornersSum = buildCustomPropSpec(f, {
    statA: statKey(BASE_KEY.P1_CORNERS, PERIOD.FULL_MATCH),
    statB: statKey(BASE_KEY.P2_CORNERS, PERIOD.FULL_MATCH),
    combinator: "add",
    comparison: ">",
    threshold: 10,
  });
  assert(
    "canonical string encodes the rule",
    cornersSum.predicate.canonicalString === "full_time.home_corners + full_time.away_corners > 10",
    cornersSum.predicate.canonicalString,
  );
  assert("corners 6+5 > 10 → yes", resolve(cornersSum.predicate, src).winningOutcome === "yes");

  const marginTwo = buildCustomPropSpec(f, {
    statA: statKey(BASE_KEY.P1_GOALS, PERIOD.FULL_MATCH),
    statB: statKey(BASE_KEY.P2_GOALS, PERIOD.FULL_MATCH),
    combinator: "subtract",
    comparison: ">=",
    threshold: 2,
  });
  assert("3-2 margin >= 2 → no", resolve(marginTwo.predicate, src).winningOutcome === "no");

  const singleStat = buildCustomPropSpec(f, {
    statA: statKey(BASE_KEY.P2_GOALS, PERIOD.FULL_MATCH),
    combinator: "single",
    comparison: "==",
    threshold: 2,
  });
  assert("away goals == 2 → yes", resolve(singleStat.predicate, src).winningOutcome === "yes");

  let threw = false;
  try {
    validateCustomProp({ statA: 1, combinator: "add", comparison: ">", threshold: 1 });
  } catch {
    threw = true;
  }
  assert("rejects 'add' without a second stat", threw);

  threw = false;
  try {
    validateCustomProp({ statA: 99, combinator: "single", comparison: ">", threshold: 1 });
  } catch {
    threw = true;
  }
  assert("rejects unknown stat keys", threw);
}

// ── Merkle proof verify + tamper ─────────────────────────────────────────────
console.log("\nMerkle proofs:");
{
  const src = finalStatSource("17588227");
  const eventStats = [
    { key: statKey(BASE_KEY.P1_GOALS, PERIOD.FULL_MATCH), value: src.score.home, period: 0 },
    { key: statKey(BASE_KEY.P2_GOALS, PERIOD.FULL_MATCH), value: src.score.away, period: 0 },
    { key: statKey(BASE_KEY.P1_CORNERS, PERIOD.FULL_MATCH), value: src.corners.home, period: 0 },
    { key: statKey(BASE_KEY.P2_CORNERS, PERIOD.FULL_MATCH), value: src.corners.away, period: 0 },
  ];
  const { validation, mainRoot } = generateProof({
    fixtureId: 17588227,
    ts: 1_700_000_000,
    eventStats,
    statIndex: 0,
    statIndex2: 1,
    siblingEventRoots: ["aa", "bb"],
    siblingSummaryLeaves: ["cc", "dd"],
    updateCount: 12,
    minTimestamp: 1,
    maxTimestamp: 2,
  });
  assert("generated proof verifies against its root", verifyValidation(validation, mainRoot).ok);
  assert("proof fails against a wrong root", !verifyValidation(validation, "deadbeef").ok);
  const tampered = { ...validation, statToProve: { ...validation.statToProve, value: 99 } };
  assert("tampered stat value fails verification", !verifyValidation(tampered, mainRoot).ok);
}

// ── LMSR AMM ─────────────────────────────────────────────────────────────────
console.log("\nLMSR AMM:");
{
  const b = 200;
  const q = [0, 0, 0]; // 3-way, uniform start
  const p0 = prices(q, b);
  const sum = p0.reduce((a, x) => a + x, 0);
  assert("prices sum to 1", Math.abs(sum - 1) < 1e-9, `sum=${sum}`);
  assert("uniform start => equal prices", Math.abs(p0[0] - 1 / 3) < 1e-9);

  // Buying an outcome raises its price and lowers the others.
  const q2 = [50, 0, 0];
  const p1 = prices(q2, b);
  assert("buying raises the bought outcome's price", p1[0] > p0[0]);
  assert("...and lowers the others", p1[1] < p0[1]);
  assert("prices still sum to 1 after a trade", Math.abs(p1.reduce((a, x) => a + x, 0) - 1) < 1e-9);

  // Cost is monotonic increasing in shares bought.
  const c10 = tradeCost(q, b, 0, 10);
  const c20 = tradeCost(q, b, 0, 20);
  assert("more shares cost strictly more", c20 > c10 && c10 > 0);

  // Cost never exceeds shares (a share can't cost more than its $1 max redemption).
  assert("buying N shares costs <= N", tradeCost(q, b, 0, 40) <= 40 + 1e-6);

  // sharesForBudget: the cost of the returned shares matches the budget.
  const budget = 30;
  const quote = sharesForBudget(q, b, 0, budget);
  assert("sharesForBudget cost ≈ budget", Math.abs(quote.cost - budget) < 1e-3, `cost=${quote.cost}`);
  assert("sharesForBudget returns positive shares", quote.shares > 0);
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);
