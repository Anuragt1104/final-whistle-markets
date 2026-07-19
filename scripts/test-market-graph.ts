/* eslint-disable no-console */
import { buildMarketGraph } from "../lib/marketGraph";
import type { MarketSummaryDTO } from "../lib/dto";

function market(index: number, parentMarketId?: string, settled = false): MarketSummaryDTO {
  return {
    marketId: `m${index}`, title: `Market ${index}`, status: settled ? "settled" : "live",
    outcomes: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }], prices: { yes: 0.5, no: 0.5 },
    volume: index, revision: 0, liquidityDepth: 50, change: { yes: 0, no: 0 }, tradable: !settled,
    kind: "micro", parentMarketId,
  };
}

let passed = 0; let failed = 0;
function assert(name: string, value: boolean) { if (value) { passed++; console.log(`  ✓ ${name}`); } else { failed++; console.error(`  ✗ ${name}`); } }

console.log("\nMarket graph snapshot:");
const chain = Array.from({ length: 12 }, (_, index) => market(index, index ? `m${index - 1}` : undefined));
const chainGraph = buildMarketGraph("f1", chain, "m11");
assert("depth is not capped at three", chainGraph.nodes.find((node) => node.id === "m11")?.depth === 12);
assert("selected ancestry remains visible", chain.every((item) => chainGraph.nodes.some((node) => node.id === item.marketId)));
assert("orphan attaches to fixture root", chainGraph.edges.some((edge) => edge.source === "fixture:f1" && edge.target === "m0"));

const crowded = Array.from({ length: 200 }, (_, index) => market(index, index > 0 ? `m${Math.floor((index - 1) / 2)}` : undefined, index < 160));
const crowdedGraph = buildMarketGraph("f2", crowded);
assert("focused viewport renders at most 60 nodes plus root/cluster", crowdedGraph.nodes.filter((node) => node.kind === "market").length <= 60);
assert("active frontier is capped at 24", crowdedGraph.activeFrontier.length <= 24);
assert("archived nodes collapse into a cluster", crowdedGraph.archiveCount > 0 && crowdedGraph.nodes.some((node) => node.kind === "archive"));
assert("complete topology count is preserved", crowdedGraph.totalMarkets === 200);
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
