/* eslint-disable no-console */
/**
 * VerifiedMarket adversarial lifecycle on devnet (stub).
 *
 * Documents the Mexico–England (fixture 18192996) replay-escrow path when live
 * France–England timing is unavailable:
 *
 *   1. initialize_verified_market — 3-outcome 1X2 with OutcomeRules bound to
 *      final period 100 (home/draw/away goals keys).
 *   2. deposit_verified — fund opposing positions before lock_time (= kickoff).
 *   3. After final: settle_verified_market with wrong outcome_index → CPI /
 *      rule mismatch must reject; correct outcome + real TxLINE proof → settle.
 *   4. claim_verified — winner takes pro-rata pool.
 *
 * Prefer live France–England `18257865` when still pre-kickoff; otherwise run
 * against Mexico–England cassette proof payloads as a labeled **replay escrow**.
 *
 * Full CPI wiring (ValidationPayload from `/api/scores/stat-validation` +
 * daily_scores_roots PDA) mirrors `devnet-trustless.ts` but uses
 * `settle_verified_market` so the on-chain rule — not the keeper — picks the
 * winning predicate.
 *
 * Run (once implemented end-to-end):
 *   cd program && TXLINE_API_TOKEN=… npx tsx scripts/devnet-verified-lifecycle.ts
 */

const FIXTURE_MEXICO_ENGLAND = 18192996;
const FIXTURE_FRANCE_ENGLAND = 18257865;

async function main() {
  console.log("devnet-verified-lifecycle — stub");
  console.log("");
  console.log("Intended path:");
  console.log("  initialize_verified_market → deposit_verified → lock");
  console.log("  → settle_verified_market (wrong outcome reject / correct settle)");
  console.log("  → claim_verified");
  console.log("");
  console.log(`Replay escrow fixture (Mexico–England): ${FIXTURE_MEXICO_ENGLAND}`);
  console.log(`Live preference when pre-kickoff:       ${FIXTURE_FRANCE_ENGLAND}`);
  console.log("");
  console.log("TODO: wire ValidationPayload from cassette / live proof, provision");
  console.log("OutcomeRules for 1X2, exercise adversarial settle, print explorer txs.");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
