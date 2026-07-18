/* eslint-disable no-console */
import { buildMarketSpec } from "../lib/predicate";
import { verifiedOutcomeRules } from "../lib/solana/settle";

let passed = 0;
let failed = 0;
function assert(name: string, condition: boolean) {
  if (condition) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.error(`  ✗ ${name}`); }
}

const fixture = { fixtureId: "18192996", homeTeam: "Mexico", awayTeam: "England" };

console.log("\nVerified outcome rules:");
const result = buildMarketSpec("match_result", fixture);
const resultRules = verifiedOutcomeRules(result.predicate, result.outcomes)!;
assert("three immutable 1X2 rules", resultRules.length === 3);
assert("home proves home-away > 0", resultRules[0].op === 2 && resultRules[0].comparison === 0 && resultRules[0].threshold.eqn(0));
assert("draw proves home-away == 0", resultRules[1].op === 2 && resultRules[1].comparison === 2 && resultRules[1].threshold.eqn(0));
assert("away proves home-away < 0", resultRules[2].op === 2 && resultRules[2].comparison === 1 && resultRules[2].threshold.eqn(0));
assert("stat keys strip app period encoding", resultRules[0].statKeyA === 1 && resultRules[0].statKeyB === 2);
assert("proof period fixed to 100", resultRules.every((rule) => rule.requiredPeriod === 100));

const totals = buildMarketSpec("total_goals_over", fixture, { threshold: 2.5 });
const totalRules = verifiedOutcomeRules(totals.predicate, totals.outcomes)!;
assert("over 2.5 maps to total > 2", totalRules[0].op === 1 && totalRules[0].comparison === 0 && totalRules[0].threshold.eqn(2));
assert("under 2.5 maps to total < 3", totalRules[1].comparison === 1 && totalRules[1].threshold.eqn(3));

const team = buildMarketSpec("team_total_goals", fixture, { threshold: 2, team: "home" });
const teamRules = verifiedOutcomeRules(team.predicate, team.outcomes)!;
assert("team 2+ maps to goals > 1", teamRules[0].op === 0 && teamRules[0].comparison === 0 && teamRules[0].threshold.eqn(1));
assert("team under 2 maps to goals < 2", teamRules[1].comparison === 1 && teamRules[1].threshold.eqn(2));

const btts = buildMarketSpec("both_teams_to_score", fixture);
assert("BTTS explicitly application-settled", verifiedOutcomeRules(btts.predicate, btts.outcomes) === null);
const scorer = buildMarketSpec("first_to_score", fixture);
assert("first scorer explicitly application-settled", verifiedOutcomeRules(scorer.predicate, scorer.outcomes) === null);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
