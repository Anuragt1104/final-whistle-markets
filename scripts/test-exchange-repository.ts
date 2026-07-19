/* eslint-disable no-console */
process.env.TXLINE_SOURCE = "replay";

import { InMemoryExchangeRepository, StaleQuoteError } from "../lib/exchangeRepository";
import { Store } from "../lib/store";

let passed = 0;
let failed = 0;
function assert(name: string, condition: boolean, detail = "") {
  if (condition) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.error(`  ✗ ${name} ${detail}`); }
}

async function main() {
  console.log("\nTransactional exchange repository:");
  const store = new Store();
  const repository = new InMemoryExchangeRepository();
  const market = store.listFixtures().flatMap((fixture) => store.marketsForFixture(fixture.fixtureId)).find((item) => item.status === "open")!;
  const outcome = market.outcomes[0].id;
  const quote = await repository.quote(store, "live", { marketId: market.marketId, walletId: "alice", outcome, side: "buy", amount: 25 });
  assert("quote exposes revision", quote.revision === 0);
  assert("quote exposes impact and expiry", Number.isFinite(quote.priceImpact) && quote.expiresAt > Date.now());

  const first = await repository.execute(store, "live", {
    marketId: market.marketId, walletId: "alice", outcome, side: "buy", amount: 25,
    expectedRevision: quote.revision, clientOrderId: "alice-order-1",
  });
  assert("first fill advances revision", first.revision === 1);

  const retry = await repository.execute(store, "live", {
    marketId: market.marketId, walletId: "alice", outcome, side: "buy", amount: 25,
    expectedRevision: quote.revision, clientOrderId: "alice-order-1",
  });
  assert("idempotent retry returns same fill", retry.tradeId === first.tradeId && retry.revision === first.revision);

  let stale = false;
  try {
    await repository.execute(store, "live", {
      marketId: market.marketId, walletId: "bob", outcome, side: "buy", amount: 10,
      expectedRevision: 0, clientOrderId: "bob-stale",
    });
  } catch (error) {
    stale = error instanceof StaleQuoteError;
  }
  assert("stale quote rejected", stale);

  const restarted = new Store();
  await repository.hydrate(restarted, "live");
  assert("market revision survives hydration", restarted.getMarket(market.marketId)?.revision === 1);
  assert("position survives hydration", restarted.positionsForWallet("alice").length === 1);

  const qBeforeEvent = structuredClone(restarted.getMarket(market.marketId)!.q);
  restarted.ingestEvent({ fixtureId: market.fixtureId, seq: 99_999, tsMs: Date.now(), clockSec: 3600, clockRunning: true, action: "goal", participant: 1, statusId: 4, gameState: 4, stats: { 1: 1, 2: 0 } });
  assert("TxLINE events do not fabricate exchange fills", JSON.stringify(restarted.getMarket(market.marketId)!.q) === JSON.stringify(qBeforeEvent));

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
main().catch((error) => { console.error(error); process.exit(1); });
