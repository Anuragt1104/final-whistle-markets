import type { MarketDTO, MarketSummaryDTO } from "./dto";

export type GraphMarket = MarketDTO | MarketSummaryDTO;

export interface MarketGraphNode {
  id: string;
  kind: "root" | "market" | "archive";
  market?: GraphMarket;
  depth: number;
  lane: number;
  x: number;
  y: number;
  archivedCount?: number;
}

export interface MarketGraphEdge { source: string; target: string; }

export interface MarketGraphSnapshot {
  fixtureId: string;
  nodes: MarketGraphNode[];
  edges: MarketGraphEdge[];
  rootIds: string[];
  activeFrontier: string[];
  archiveCount: number;
  totalMarkets: number;
  width: number;
  height: number;
}

export function buildMarketGraph(fixtureId: string, markets: GraphMarket[], selectedId?: string | null): MarketGraphSnapshot {
  const rootId = `fixture:${fixtureId}`;
  const byId = new Map(markets.map((market) => [market.marketId, market]));
  const children = new Map<string, string[]>();
  for (const market of markets) {
    const parent = market.parentMarketId && byId.has(market.parentMarketId) ? market.parentMarketId : rootId;
    children.set(parent, [...(children.get(parent) ?? []), market.marketId]);
  }

  const depthMemo = new Map<string, number>([[rootId, 0]]);
  function depthOf(id: string, visiting = new Set<string>()): number {
    if (depthMemo.has(id)) return depthMemo.get(id)!;
    if (visiting.has(id)) return 1;
    visiting.add(id);
    const market = byId.get(id);
    const parent = market?.parentMarketId && byId.has(market.parentMarketId) ? market.parentMarketId : rootId;
    const depth = depthOf(parent, visiting) + 1;
    depthMemo.set(id, depth);
    visiting.delete(id);
    return depth;
  }
  for (const market of markets) depthOf(market.marketId);

  const activeFrontier = markets
    .filter((market) => market.tradable && market.status !== "settled")
    .sort((a, b) => b.volume - a.volume || b.marketId.localeCompare(a.marketId))
    .slice(0, 24)
    .map((market) => market.marketId);
  const visible = new Set(activeFrontier);

  if (selectedId && byId.has(selectedId)) {
    let cursor: string | undefined = selectedId;
    while (cursor && byId.has(cursor)) {
      visible.add(cursor);
      const parent: string | undefined = byId.get(cursor)?.parentMarketId;
      cursor = parent && byId.has(parent) ? parent : undefined;
    }
    const queue = [selectedId];
    while (queue.length && visible.size < 60) {
      const parent = queue.shift()!;
      for (const child of children.get(parent) ?? []) {
        visible.add(child);
        queue.push(child);
        if (visible.size >= 60) break;
      }
    }
  }

  for (const market of markets.slice().sort((a, b) => {
    const stateA = a.status === "settled" ? 1 : 0;
    const stateB = b.status === "settled" ? 1 : 0;
    return stateA - stateB || b.marketId.localeCompare(a.marketId);
  })) {
    if (visible.size >= 60) break;
    visible.add(market.marketId);
  }

  const visibleMarkets = markets.filter((market) => visible.has(market.marketId));
  const byDepth = new Map<number, GraphMarket[]>();
  for (const market of visibleMarkets) {
    const depth = depthOf(market.marketId);
    byDepth.set(depth, [...(byDepth.get(depth) ?? []), market]);
  }
  for (const items of byDepth.values()) items.sort((a, b) => a.marketId.localeCompare(b.marketId));

  const nodes: MarketGraphNode[] = [{ id: rootId, kind: "root", depth: 0, lane: 0, x: 80, y: 100 }];
  for (const [depth, items] of [...byDepth.entries()].sort((a, b) => a[0] - b[0])) {
    items.forEach((market, lane) => nodes.push({
      id: market.marketId,
      kind: "market",
      market,
      depth,
      lane,
      x: 80 + depth * 230,
      y: 80 + lane * 150,
    }));
  }

  const archiveCount = Math.max(0, markets.length - visibleMarkets.length);
  if (archiveCount) {
    nodes.push({ id: `${rootId}:archive`, kind: "archive", depth: 1, lane: (byDepth.get(1)?.length ?? 0), x: 310, y: 80 + (byDepth.get(1)?.length ?? 0) * 150, archivedCount: archiveCount });
  }
  const nodeIds = new Set(nodes.map((node) => node.id));
  const edges: MarketGraphEdge[] = [];
  for (const market of visibleMarkets) {
    const parent = market.parentMarketId && nodeIds.has(market.parentMarketId) ? market.parentMarketId : rootId;
    edges.push({ source: parent, target: market.marketId });
  }
  if (archiveCount) edges.push({ source: rootId, target: `${rootId}:archive` });
  const maxDepth = Math.max(1, ...nodes.map((node) => node.depth));
  const maxLane = Math.max(1, ...nodes.map((node) => node.lane));
  return {
    fixtureId,
    nodes,
    edges,
    rootIds: [rootId],
    activeFrontier,
    archiveCount,
    totalMarkets: markets.length,
    width: 300 + maxDepth * 230,
    height: 260 + maxLane * 150,
  };
}
