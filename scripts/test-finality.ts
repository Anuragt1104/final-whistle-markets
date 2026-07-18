/* eslint-disable no-console */
process.env.TXLINE_SOURCE = "replay";

import { isFinalGameState, isFinalScoreEvent, finalitySourceOf, STATUS_FINALISED } from "../lib/stats";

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

console.log("\nFinality:");
assert("legacy status 5", isFinalGameState(5));
assert("status 100 finalised", isFinalGameState(STATUS_FINALISED));
assert("game_finalised action", isFinalScoreEvent({ action: "game_finalised", statusId: 100, period: 100 }));
assert("period 100", isFinalScoreEvent({ period: 100 }));
assert("statusId 5", isFinalScoreEvent({ statusId: 5 }));
assert("not final in-play", !isFinalScoreEvent({ statusId: 2, action: "goal" }));
assert("source game_finalised", finalitySourceOf({ action: "game_finalised" }) === "game_finalised");
assert("source period_100", finalitySourceOf({ period: 100 }) === "period_100");
assert("source status_5", finalitySourceOf({ statusId: 5 }) === "status_5");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
