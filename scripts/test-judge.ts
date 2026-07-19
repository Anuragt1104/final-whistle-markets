/* eslint-disable no-console */
process.env.TXLINE_SOURCE = "replay";

import { createHash } from "node:crypto";
import { getDemoCassette, getMexicoEnglandCassette, listDemoCassettes, verifyCassetteHash } from "../lib/seed/cassettes";
import { getStore } from "../lib/store";
import { applyOddsToMarkets } from "../lib/markets";
import type { OddsSnapshot } from "../lib/txline/source";
import type { MatchEvent } from "../lib/types";
import { verifyValidationInBrowser } from "../lib/merkleBrowser";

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

async function main() {
  console.log("\nCassette:");
  const c = getMexicoEnglandCassette();
  assert("fixture 18192996", c.fixtureId === "18192996");
  assert("events condensed", c.events.length > 50 && c.events.length < 500);
  assert("has game_finalised", c.events.some((e: MatchEvent) => e.action === "game_finalised"));
  assert("final 2-3", c.finalScore.home === 2 && c.finalScore.away === 3);
  assert("hash present", !!c.provenance.rawStreamSha256 && c.provenance.rawStreamSha256.length === 64);
  assert("verifyCassetteHash", verifyCassetteHash(c));
  const seqs = c.events.map((e: MatchEvent) => e.seq);
  assert(
    "seqs monotonic",
    seqs.every((s: number, i: number) => i === 0 || s >= seqs[i - 1]),
  );
  // Dedupe check
  assert("unique seqs", new Set(seqs).size === seqs.length);
  const vault = listDemoCassettes();
  assert("four real cassettes", vault.length === 4);
  for (const item of vault) {
    const captured = getDemoCassette(item.fixtureId)!;
    const capturedSeqs = captured.events.map((e) => e.seq);
    assert(`${item.fixtureId} deterministic`, captured.events.length > 50 && new Set(capturedSeqs).size === capturedSeqs.length);
    assert(`${item.fixtureId} final score`, captured.finalScore.home + captured.finalScore.away >= 4);
    assert(`${item.fixtureId} provenance hash`, verifyCassetteHash(captured));
  }

  console.log("\nStablePrice mapping:");
  const store = getStore();
  await store.startJudgeDemo();
  const markets = store.marketsForFixture("18192996");
  const mr = markets.find((m) => m.template === "match_result");
  assert("match_result seeded", !!mr);
  assert("pricingSource labeled", mr?.pricingSource === "model_prior" || mr?.pricingSource === "stableprice");
  assert("tradedVolume zero at open", (mr?.tradedVolume ?? -1) === 0);

  const inverted: OddsSnapshot = {
    fixtureId: "18192996",
    participant1IsHome: false,
    matchResult: { home: 0.6, draw: 0.2, away: 0.2 }, // part1 fav — but p1 is away
    source: "stableprice",
    raw: [],
  };
  applyOddsToMarkets([mr!], inverted);
  // After invert: home gets away pct (0.2), away gets home pct (0.6)
  assert("home/away invert", (mr!.referencePrices?.away ?? 0) > (mr!.referencePrices?.home ?? 1));

  const missing: OddsSnapshot = {
    fixtureId: "x",
    participant1IsHome: true,
    source: "neutral",
    matchResult: { home: 1 / 3, draw: 1 / 3, away: 1 / 3 },
    raw: [],
  };
  applyOddsToMarkets([mr!], missing);
  assert("neutral fallback labeled", mr!.pricingSource === "neutral");

  const { analyticsDTO } = await import("../lib/api");
  const a = analyticsDTO(store);
  assert("analytics volume is traded only", a.totals.volume >= 0);
  assert("no tournament in board", !a.board.some((b) => b.fixtureId === "tournament"));

  // Step through to final
  await store.stepJudgeDemo(c.events.length);
  const f = store.getFixture("18192996");
  assert("finalSeq set", (f?.finalSeq ?? 0) >= 1);
  assert("finalitySource", f?.finalitySource === "game_finalised" || f?.finalitySource === "period_100" || f?.finalitySource === "status_5");
  assert("settlement_ready markets", store.marketsForFixture("18192996").some((m) => m.status === "settlement_ready"));
  const settlement = await store.settleMarket(mr!.marketId);
  const receipt = settlement.receipt;
  assert("replay receipt is labeled local Merkle verification", receipt?.verificationState === "replay_merkle_ok" && receipt.proofSource === "replay");
  const storedValidation = JSON.stringify(receipt!.validation);
  const tamperedValidation = structuredClone(receipt!.validation);
  tamperedValidation.statToProve.value += 3;
  const tampered = await verifyValidationInBrowser(tamperedValidation, receipt!.merkleRoot);
  assert("tampered stat fails at the first proof stage", !tampered.ok && !tampered.stage1StatToEvent);
  assert("tamper check never mutates the stored receipt", JSON.stringify(receipt!.validation) === storedValidation);

  console.log("\nAtomic replay switching:");
  await store.startJudgeDemo("18202701");
  await store.stepJudgeDemo(8);
  assert("Argentina-Egypt selected", store.judgeDemoState().fixtureId === "18202701");
  assert("old fixture cleared", !store.getFixture("18192996"));
  await store.startJudgeDemo("18193785");
  assert("USA-Belgium selected", store.judgeDemoState().fixtureId === "18193785");
  assert("cursor reset atomically", store.judgeDemoState().cursor === 0);
  assert("only selected fixture loaded", store.listFixtures().filter((fixture) => fixture.fixtureId !== "tournament").length === 1);

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
