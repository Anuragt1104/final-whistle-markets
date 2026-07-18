"use client";

import { useEffect, useMemo, useRef } from "react";
import clsx from "clsx";
import type { MarketDTO, MarketSummaryDTO } from "@/lib/dto";

type AnyMarket = MarketDTO | MarketSummaryDTO;
type NodePoint = { market: AnyMarket; x: number; y: number; column: number };

const COLUMN: Record<string, number> = {
  result: 0,
  goals: 1,
  corners: 1,
  penalties: 2,
  cards: 2,
  var: 2,
  next: 3,
  props: 3,
  meso: 1,
};

function dominant(market: AnyMarket) {
  const first = market.outcomes[0];
  let best = { id: first?.id ?? "yes", label: first?.label ?? "YES", price: market.prices[first?.id ?? "yes"] ?? 0 };
  for (const outcome of market.outcomes) {
    const price = market.prices[outcome.id] ?? 0;
    if (price > best.price) best = { id: outcome.id, label: outcome.label, price };
  }
  return best;
}

function nodePoints(markets: AnyMarket[]): NodePoint[] {
  const grouped = new Map<number, AnyMarket[]>();
  const ranked = markets.slice().sort((a, b) => {
    const rank = (market: AnyMarket) => market.tradable ? 0 : market.status !== "settled" ? 1 : 2;
    return rank(a) - rank(b);
  });
  for (const market of ranked.slice(0, 60)) {
    const column = COLUMN[market.graphNodeKind ?? (market.kind === "micro" ? "next" : "meso")] ?? 2;
    grouped.set(column, [...(grouped.get(column) ?? []), market]);
  }
  const points: NodePoint[] = [];
  for (const [column, items] of grouped) {
    items.slice(0, 5).forEach((market, index, visible) => {
      const count = visible.length;
      points.push({
        market,
        column,
        x: 12 + column * 24.8,
        y: count === 1 ? 50 : 12 + (index * 76) / Math.max(1, count - 1),
      });
    });
  }
  return points;
}

export function LivingGraph({
  markets,
  selectedId,
  onSelect,
}: {
  markets: AnyMarket[];
  selectedId?: string | null;
  onSelect: (marketId: string) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const points = useMemo(() => nodePoints(markets), [markets]);
  const byId = useMemo(() => new Map(points.map((point) => [point.market.marketId, point])), [points]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    function navigate(event: KeyboardEvent) {
      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Enter"].includes(event.key)) return;
      if (!points.length) return;
      const current = byId.get(selectedId ?? "") ?? points[0];
      if (event.key === "Enter") {
        onSelect(current.market.marketId);
        return;
      }
      event.preventDefault();
      const horizontal = event.key === "ArrowLeft" || event.key === "ArrowRight";
      const sign = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
      const candidates = points.filter((point) => horizontal ? Math.sign(point.x - current.x) === sign : Math.sign(point.y - current.y) === sign);
      const next = candidates.sort((a, b) => {
        const da = horizontal ? Math.abs(a.x - current.x) * 2 + Math.abs(a.y - current.y) : Math.abs(a.y - current.y) * 2 + Math.abs(a.x - current.x);
        const db = horizontal ? Math.abs(b.x - current.x) * 2 + Math.abs(b.y - current.y) : Math.abs(b.y - current.y) * 2 + Math.abs(b.x - current.x);
        return da - db;
      })[0];
      if (next) onSelect(next.market.marketId);
    }
    root.addEventListener("keydown", navigate);
    return () => root.removeEventListener("keydown", navigate);
  }, [byId, onSelect, points, selectedId]);

  const selected = byId.get(selectedId ?? "");

  return (
    <section className="living-panel" aria-labelledby="living-graph-title">
      <header className="graph-header">
        <div><span className="eyebrow">SPATIAL MARKET TOPOLOGY</span><h2 id="living-graph-title">LIVING MARKET GRAPH</h2></div>
        <div className="graph-legend"><span>OPEN</span><span>EVENT-BORN</span><span>ARCHIVED</span></div>
      </header>
      <div className="living-graph" ref={rootRef} tabIndex={0}>
        <div className="pitch-markings" aria-hidden="true"><span /><i /></div>
        <svg className="graph-paths" viewBox="0 0 1000 560" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="pathLive" x1="0" x2="1"><stop stopColor="#C7FF00" /><stop offset="1" stopColor="#00E5FF" /></linearGradient>
          </defs>
          {points.map((point) => {
            const parent = byId.get(point.market.parentMarketId ?? "") ?? points.find((candidate) => candidate.column === Math.max(0, point.column - 1));
            if (!parent || parent.market.marketId === point.market.marketId) return null;
            const active = selected && (selected.market.marketId === point.market.marketId || selected.market.marketId === parent.market.marketId);
            return (
              <path
                key={`${parent.market.marketId}-${point.market.marketId}`}
                d={`M ${parent.x * 10 + 55} ${parent.y * 5.6} C ${(parent.x + 10) * 10} ${parent.y * 5.6}, ${(point.x - 10) * 10} ${point.y * 5.6}, ${point.x * 10 - 55} ${point.y * 5.6}`}
                className={clsx("market-path", active && "market-path-active", point.market.impossible && "market-path-collapsed")}
              />
            );
          })}
        </svg>
        {points.map((point) => {
          const primary = dominant(point.market);
          const isSelected = selectedId === point.market.marketId;
          const unrelated = Boolean(selected) && !isSelected && point.market.parentMarketId !== selected?.market.marketId && selected?.market.parentMarketId !== point.market.marketId;
          return (
            <button
              key={point.market.marketId}
              type="button"
              className={clsx(
                "market-node",
                point.market.kind === "micro" && "market-node-born",
                point.market.status === "settled" && "market-node-archived",
                (point.market.status === "locked" || point.market.status === "proof_pending") && "market-node-frozen",
                point.market.impossible && "market-node-impossible",
                isSelected && "market-node-selected",
                unrelated && "market-node-unrelated",
              )}
              style={{ left: `${point.x}%`, top: `${point.y}%` }}
              onClick={() => onSelect(point.market.marketId)}
              aria-pressed={isSelected}
            >
              <span className="node-kind">{point.market.graphNodeKind ?? point.market.kind ?? "MARKET"}</span>
              <strong>{point.market.title}</strong>
              <span className="node-price"><b>{Math.round(primary.price * 100)}</b><i>¢</i><small>{primary.label}</small></span>
              {point.market.referencePrices?.[primary.id] !== undefined && (
                <span className="node-reference">REF {Math.round(point.market.referencePrices[primary.id] * 100)}¢</span>
              )}
              <span className="node-state">{point.market.status === "settled" ? "ARCHIVED" : point.market.tradable ? "TRADING" : point.market.status.toUpperCase()}</span>
            </button>
          );
        })}
        {!points.length && <p className="graph-empty">ROOT MARKETS WILL MATERIALIZE AT CHANNEL OPEN</p>}
        <div className="market-trail" aria-hidden="true" />
      </div>
      <footer className="graph-footer"><span>ARROW KEYS NAVIGATE</span><span>ENTER OPENS TRADE</span><span>MAX 60 ACTIVE NODES</span></footer>
    </section>
  );
}
