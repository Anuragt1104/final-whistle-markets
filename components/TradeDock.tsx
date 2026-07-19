"use client";

import { useState } from "react";
import type { MarketDTO, PositionDTO } from "@/lib/dto";
import { MarketCard } from "./MarketCard";

export function TradeDock({
  market,
  positions,
  balance,
  onClose,
}: {
  market: MarketDTO | null;
  positions: PositionDTO[];
  balance?: number;
  onClose: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  if (!market) {
    return (
      <aside className="trade-dock trade-dock-empty">
        <span className="eyebrow">TRADE DOCK / NO TARGET</span>
        <strong>SELECT A NODE</strong>
        <p>Choose a market in the graph. The match context stays visible while the ticket opens here.</p>
      </aside>
    );
  }
  const reference = market.referencePrices ? Object.values(market.referencePrices)[0] : undefined;
  const current = market.prices[market.outcomes[0]?.id] ?? 0;
  return (
    <aside className={`trade-dock ${expanded ? "trade-dock-expanded" : ""}`}>
      <header>
        <div><span className="eyebrow">SELECTED NODE</span><strong>{market.title}</strong></div>
        <button type="button" onClick={onClose} aria-label="Close trade dock">×</button>
      </header>
      <div className="dock-readout">
        <div><small>CURRENT</small><strong>{Math.round(current * 100)}¢</strong></div>
        <div><small>TXLINE REF</small><strong>{reference === undefined ? "—" : `${Math.round(reference * 100)}¢`}</strong></div>
        <div><small>SPREAD</small><strong>{reference === undefined ? "—" : `${((current - reference) * 100).toFixed(1)}¢`}</strong></div>
        <div><small>BALANCE</small><strong>{balance === undefined ? "CONNECT" : `${(balance / 1_000_000).toFixed(0)} mUSDC`}</strong></div>
      </div>
      <div className="side-switch" aria-label="Trade side">
        <span>BUY / BUILD POSITION</span><span>SELL / EXIT POSITION</span>
      </div>
      <div className="dock-ticket"><MarketCard market={market} myPositions={positions} /></div>
      <button className="mobile-dock-toggle" type="button" onClick={() => setExpanded((value) => !value)}>
        {expanded ? "COLLAPSE TICKET" : "BUY / SELL"}
      </button>
    </aside>
  );
}
