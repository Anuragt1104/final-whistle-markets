"use client";

import { motion, AnimatePresence } from "framer-motion";
import clsx from "clsx";

export interface PriceJumpItem {
  id: string;
  marketId: string;
  marketTitle: string;
  outcome: string;
  from: number;
  to: number;
  eventLabel: string;
  minute: number;
  ts: number;
}

/** Volatility / trade tape — price jumps keyed to TxLINE events (not fan "calls"). */
export function VolatilityTape({
  items,
  onSelectMarket,
}: {
  items: PriceJumpItem[];
  onSelectMarket?: (marketId: string) => void;
}) {
  if (items.length === 0) {
    return (
      <div className="card p-4 text-sm text-muted">
        No price jumps yet — when TxLINE fires a goal, card, or VAR, meso books reprice here.
      </div>
    );
  }

  return (
    <div className="card overflow-hidden">
      <div className="border-b border-white/5 px-3 py-2">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-muted">Volatility tape</h3>
        <p className="text-[11px] text-muted/70">Implied-prob moves keyed to feed events</p>
      </div>
      <div className="max-h-72 space-y-0 overflow-y-auto">
        <AnimatePresence initial={false}>
          {items.map((j) => {
            const delta = j.to - j.from;
            const up = delta >= 0;
            return (
              <motion.button
                key={j.id}
                type="button"
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                onClick={() => onSelectMarket?.(j.marketId)}
                className="flex w-full items-start gap-2 border-b border-white/[0.03] px-3 py-2.5 text-left text-xs transition hover:bg-white/[0.03]"
              >
                <span className={clsx("mt-0.5 font-semibold", up ? "text-grass-300" : "text-hot-300")}>
                  {up ? "▲" : "▼"}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-chalk/90">
                    {j.eventLabel} → {j.marketTitle}
                  </div>
                  <div className="mt-0.5 tabular-nums text-muted">
                    {j.outcome} {Math.round(j.from * 100)}¢ → {Math.round(j.to * 100)}¢{" "}
                    <span className={up ? "text-grass-300" : "text-hot-300"}>
                      ({up ? "+" : ""}
                      {(delta * 100).toFixed(1)})
                    </span>
                  </div>
                </div>
              </motion.button>
            );
          })}
        </AnimatePresence>
      </div>
    </div>
  );
}
