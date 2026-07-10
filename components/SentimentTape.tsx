"use client";

import { motion, AnimatePresence } from "framer-motion";

export interface TapeItem {
  id: string;
  kind: string;
  label: string;
  amount: number;
  walletShort: string;
  ts: number;
}

/** Live anonymized call tape — sentiment as product. */
export function SentimentTape({ items }: { items: TapeItem[] }) {
  if (items.length === 0) {
    return (
      <div className="card p-4 text-sm text-muted">
        No calls yet this match — be the first on the tape.
      </div>
    );
  }
  return (
    <div className="card overflow-hidden">
      <div className="border-b border-white/5 px-3 py-2">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-muted">Live call tape</h3>
        <p className="text-[11px] text-muted/70">What fans are calling right now</p>
      </div>
      <div className="max-h-64 space-y-0 overflow-y-auto">
        <AnimatePresence initial={false}>
          {items.map((ev) => (
            <motion.div
              key={ev.id}
              initial={{ opacity: 0, x: -8 }}
              animate={{ opacity: 1, x: 0 }}
              className="flex items-start gap-2 border-b border-white/[0.03] px-3 py-2 text-xs"
            >
              <span
                className={
                  ev.kind === "micro"
                    ? "text-board-400"
                    : ev.kind === "parlay"
                      ? "text-sky-300"
                      : "text-muted"
                }
              >
                {ev.kind === "micro" ? "⚡" : ev.kind === "parlay" ? "⛓" : "·"}
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-chalk/80">{ev.label}</div>
                <div className="text-muted">
                  {ev.walletShort}… · ${ev.amount}
                </div>
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}
