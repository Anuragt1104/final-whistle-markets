"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import { buildMarketGraph } from "@/lib/marketGraph";
import type { MarketDTO, MarketSummaryDTO } from "@/lib/dto";

type AnyMarket = MarketDTO | MarketSummaryDTO;

function dominant(market: AnyMarket) {
  return market.outcomes.reduce<{ id: string; label: string; price: number }>((best, outcome) => {
    const price = market.prices[outcome.id] ?? 0;
    return price > best.price ? { id: outcome.id, label: outcome.label, price } : best;
  }, { id: market.outcomes[0]?.id ?? "yes", label: market.outcomes[0]?.label ?? "YES", price: market.prices[market.outcomes[0]?.id ?? "yes"] ?? 0 });
}

export function LivingGraph({ fixtureId, markets, selectedId, onSelect }: {
  fixtureId: string;
  markets: AnyMarket[];
  selectedId?: string | null;
  onSelect: (marketId: string) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const [viewport, setViewport] = useState({ x: 24, y: 20, scale: 0.8 });
  const [showArchive, setShowArchive] = useState(false);
  const topologyKey = markets.map((market) => `${market.marketId}:${market.parentMarketId ?? "root"}:${market.status === "settled" ? "s" : "a"}`).join("|");
  const topologyRef = useRef<{ key: string; showArchive: boolean; markets: AnyMarket[] }>();
  if (!topologyRef.current || topologyRef.current.key !== topologyKey || topologyRef.current.showArchive !== showArchive) {
    topologyRef.current = {
      key: topologyKey,
      showArchive,
      markets: showArchive
        ? [...markets.filter((market) => market.status !== "settled"), ...markets.filter((market) => market.status === "settled").slice(-60)]
        : markets,
    };
  }
  // Price patches update latestById. The expensive DAG layout only changes with topology or focus.
  const graph = useMemo(
    () => buildMarketGraph(fixtureId, topologyRef.current?.markets ?? [], selectedId),
    [fixtureId, topologyKey, selectedId, showArchive],
  );
  const latestById = useMemo(() => new Map(markets.map((market) => [market.marketId, market])), [markets]);
  const nodeById = useMemo(() => new Map(graph.nodes.map((node) => [node.id, node])), [graph]);
  const related = useMemo(() => {
    const ids = new Set<string>();
    if (!selectedId) return ids;
    ids.add(selectedId);
    let cursor = latestById.get(selectedId)?.parentMarketId;
    while (cursor && latestById.has(cursor)) { ids.add(cursor); cursor = latestById.get(cursor)?.parentMarketId; }
    for (const market of markets) if (market.parentMarketId === selectedId) ids.add(market.marketId);
    return ids;
  }, [latestById, markets, selectedId]);

  useEffect(() => {
    if (!selectedId) return;
    const node = nodeById.get(selectedId);
    const root = rootRef.current;
    if (!node || !root) return;
    const rect = root.getBoundingClientRect();
    setViewport((current) => ({ ...current, x: rect.width / 2 - node.x * current.scale, y: rect.height / 2 - node.y * current.scale }));
  }, [nodeById, selectedId]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const navigate = (event: KeyboardEvent) => {
      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Enter"].includes(event.key)) return;
      const nodes = graph.nodes.filter((node) => node.kind === "market");
      if (!nodes.length) return;
      const current = nodeById.get(selectedId ?? "") ?? nodes[0];
      if (event.key === "Enter") { onSelect(current.id); return; }
      event.preventDefault();
      const horizontal = event.key === "ArrowLeft" || event.key === "ArrowRight";
      const sign = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
      const next = nodes.filter((node) => Math.sign((horizontal ? node.x - current.x : node.y - current.y)) === sign)
        .sort((a, b) => (horizontal ? Math.abs(a.x - current.x) * 2 + Math.abs(a.y - current.y) : Math.abs(a.y - current.y) * 2 + Math.abs(a.x - current.x))
          - (horizontal ? Math.abs(b.x - current.x) * 2 + Math.abs(b.y - current.y) : Math.abs(b.y - current.y) * 2 + Math.abs(b.x - current.x)))[0];
      if (next) onSelect(next.id);
    };
    root.addEventListener("keydown", navigate);
    return () => root.removeEventListener("keydown", navigate);
  }, [graph.nodes, nodeById, onSelect, selectedId]);

  return (
    <section className="living-panel" aria-labelledby="living-graph-title">
      <header className="graph-header">
        <div><span className="eyebrow">CAUSAL MARKET DAG / {graph.totalMarkets} NODES</span><h2 id="living-graph-title">LIVING MARKET GRAPH</h2></div>
        <div className="graph-tools">
          <button onClick={() => setViewport((v) => ({ ...v, scale: Math.max(.45, v.scale - .1) }))} aria-label="Zoom out">−</button>
          <span>{Math.round(viewport.scale * 100)}%</span>
          <button onClick={() => setViewport((v) => ({ ...v, scale: Math.min(1.5, v.scale + .1) }))} aria-label="Zoom in">+</button>
          {graph.archiveCount > 0 && <button onClick={() => setShowArchive((value) => !value)}>{showArchive ? "ACTIVE" : `ARCHIVE ${graph.archiveCount}`}</button>}
        </div>
      </header>
      <div
        className="living-graph"
        ref={rootRef}
        tabIndex={0}
        onWheel={(event) => {
          event.preventDefault();
          const next = Math.max(.45, Math.min(1.5, viewport.scale - event.deltaY * .001));
          setViewport((current) => ({ ...current, scale: next }));
        }}
        onPointerDown={(event) => {
          if ((event.target as HTMLElement).closest("button")) return;
          drag.current = { x: event.clientX, y: event.clientY, panX: viewport.x, panY: viewport.y };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          if (!drag.current) return;
          setViewport((current) => ({ ...current, x: drag.current!.panX + event.clientX - drag.current!.x, y: drag.current!.panY + event.clientY - drag.current!.y }));
        }}
        onPointerUp={() => { drag.current = null; }}
      >
        <div className="pitch-markings" aria-hidden="true"><span /><i /></div>
        <div className="graph-canvas" style={{ width: graph.width, height: graph.height, transform: `translate3d(${viewport.x}px,${viewport.y}px,0) scale(${viewport.scale})` }}>
          <svg className="graph-paths" width={graph.width} height={graph.height} viewBox={`0 0 ${graph.width} ${graph.height}`} aria-hidden="true">
            <defs><linearGradient id="pathLive" x1="0" x2="1"><stop stopColor="#C7FF00" /><stop offset="1" stopColor="#00E5FF" /></linearGradient></defs>
            {graph.edges.map((edge) => {
              const source = nodeById.get(edge.source); const target = nodeById.get(edge.target);
              if (!source || !target) return null;
              const active = selectedId === source.id || selectedId === target.id;
              return <path key={`${edge.source}-${edge.target}`} d={`M ${source.x + 65} ${source.y} C ${source.x + 130} ${source.y}, ${target.x - 130} ${target.y}, ${target.x - 65} ${target.y}`} className={clsx("market-path", active && "market-path-active")} />;
            })}
          </svg>
          {graph.nodes.map((node) => {
            if (node.kind === "root") return <div key={node.id} className="graph-root-node" style={{ left: node.x, top: node.y }}><small>FIXTURE ROOT</small><strong>{fixtureId}</strong></div>;
            if (node.kind === "archive") return <button key={node.id} type="button" className="graph-archive-node" style={{ left: node.x, top: node.y }} onClick={() => setShowArchive(true)}><small>COLLAPSED HISTORY</small><strong>{node.archivedCount}</strong><span>SETTLED NODES</span></button>;
            const market = latestById.get(node.id) ?? node.market!;
            const primary = dominant(market);
            const selected = selectedId === market.marketId;
            const unrelated = Boolean(selectedId) && !related.has(market.marketId);
            return (
              <button key={node.id} type="button" className={clsx("market-node", market.kind === "micro" && "market-node-born", market.status === "settled" && "market-node-archived", selected && "market-node-selected", unrelated && "market-node-unrelated")} style={{ left: node.x, top: node.y }} onClick={() => onSelect(market.marketId)} aria-pressed={selected}>
                <span className="node-kind">D{node.depth} / {market.graphNodeKind ?? market.kind ?? "MARKET"}</span>
                <strong>{market.title}</strong>
                <span className="node-price"><b>{Math.round(primary.price * 100)}</b><i>¢</i><small>{primary.label}</small></span>
                {market.referencePrices?.[primary.id] !== undefined && <span className="node-reference">REF {Math.round(market.referencePrices[primary.id] * 100)}¢</span>}
                <span className="node-state">{market.status === "settled" ? "ARCHIVED" : market.tradable ? "TRADING" : market.status.toUpperCase()}</span>
              </button>
            );
          })}
        </div>
        {!markets.length && <p className="graph-empty">ROOT MARKETS WILL MATERIALIZE AT CHANNEL OPEN</p>}
      </div>
      <footer className="graph-footer"><span>DRAG TO PAN / WHEEL TO ZOOM</span><span>ARROWS NAVIGATE</span><span>{graph.activeFrontier.length} ACTIVE / {graph.archiveCount} ARCHIVED</span></footer>
    </section>
  );
}
