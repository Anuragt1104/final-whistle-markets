"use client";

import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import clsx from "clsx";
import type { MarketDTO, MarketSummaryDTO } from "@/lib/dto";

type AnyMarket = MarketDTO | MarketSummaryDTO;

const BRANCHES: { kind: string; label: string }[] = [
  { kind: "result", label: "Result" },
  { kind: "goals", label: "Goals" },
  { kind: "corners", label: "Corners" },
  { kind: "penalties", label: "Penalties" },
  { kind: "cards", label: "Cards" },
  { kind: "var", label: "VAR" },
  { kind: "next", label: "Next" },
  { kind: "props", label: "Props" },
  { kind: "meso", label: "Other" },
];

function primaryPrice(m: AnyMarket): { id: string; p: number; delta: number } {
  let best = m.outcomes[0]?.id ?? "yes";
  let bestP = m.prices[best] ?? 0;
  for (const o of m.outcomes) {
    const p = m.prices[o.id] ?? 0;
    if (p > bestP) {
      best = o.id;
      bestP = p;
    }
  }
  return { id: best, p: bestP, delta: m.change[best] ?? 0 };
}

function statusTone(m: AnyMarket): string {
  if (m.status === "settled") return "border-white/10 bg-white/[0.03] opacity-60";
  if (m.status === "locked" || m.status === "proof_pending") return "border-hot-400/30 bg-hot-400/5";
  if (m.tradable) return "border-board-500/40 bg-board-500/10";
  return "border-white/10 bg-white/[0.04]";
}

export function MarketGraph({
  markets,
  selectedId,
  onSelect,
}: {
  markets: AnyMarket[];
  selectedId?: string | null;
  onSelect: (marketId: string) => void;
}) {
  const [flashId, setFlashId] = useState<string | null>(null);

  const grouped = useMemo(() => {
    const map = new Map<string, AnyMarket[]>();
    for (const m of markets) {
      const k = m.graphNodeKind || (m.kind === "micro" ? "next" : "meso");
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(m);
    }
    return BRANCHES.map((b) => ({ ...b, nodes: map.get(b.kind) ?? [] })).filter((b) => b.nodes.length > 0);
  }, [markets]);

  // Pulse newly tradable micro nodes
  const liveIds = useMemo(
    () => new Set(markets.filter((m) => m.kind === "micro" && m.tradable).map((m) => m.marketId)),
    [markets],
  );

  if (markets.length === 0) {
    return (
      <div className="card p-5 text-sm text-muted">
        Markets mint into the living graph as the match opens — root nodes first, then event branches.
      </div>
    );
  }

  return (
    <section className="overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-br from-night-700/40 via-night-800/20 to-transparent">
      <div className="border-b border-white/5 px-4 py-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="display text-xl leading-none text-board-400">LIVING MARKET GRAPH</h2>
          <p className="text-xs text-muted">
            Nodes spawn &amp; settle on TxLINE events · tap a node to trade
          </p>
        </div>
      </div>

      <div className="space-y-4 p-4">
        {/* Root rail — match result always first if present */}
        {grouped.map((branch) => (
          <div key={branch.kind}>
            <div className="mb-2 flex items-center gap-2">
              <span className="label text-[10px]">{branch.label}</span>
              <div className="h-px flex-1 bg-white/5" />
            </div>
            <div className="flex flex-wrap gap-2">
              <AnimatePresence mode="popLayout">
                {branch.nodes.map((m) => {
                  const prim = primaryPrice(m);
                  const selected = selectedId === m.marketId;
                  const flashing = liveIds.has(m.marketId);
                  return (
                    <motion.button
                      key={m.marketId}
                      layout
                      initial={{ opacity: 0, scale: 0.85, y: 8 }}
                      animate={{
                        opacity: m.impossible ? 0.35 : 1,
                        scale: selected ? 1.04 : 1,
                        y: 0,
                      }}
                      exit={{ opacity: 0, scale: 0.9 }}
                      transition={{ type: "spring", stiffness: 320, damping: 22 }}
                      onClick={() => {
                        onSelect(m.marketId);
                        setFlashId(m.marketId);
                        setTimeout(() => setFlashId(null), 600);
                      }}
                      className={clsx(
                        "min-w-[140px] max-w-[200px] rounded-xl border px-3 py-2.5 text-left transition",
                        statusTone(m),
                        selected && "ring-2 ring-board-400/60",
                        (flashing || flashId === m.marketId) && "animate-board-flash",
                      )}
                    >
                      <div className="truncate text-[11px] font-semibold uppercase tracking-wide text-muted">
                        {m.kind === "micro" ? "⚡ " : ""}
                        {m.title}
                      </div>
                      <div className="mt-1 flex items-baseline justify-between gap-2">
                        <span className="display text-2xl leading-none tabular-nums text-chalk">
                          {Math.round(prim.p * 100)}¢
                        </span>
                        <span
                          className={clsx(
                            "text-[11px] font-semibold tabular-nums",
                            prim.delta > 0.005
                              ? "text-grass-300"
                              : prim.delta < -0.005
                                ? "text-hot-300"
                                : "text-muted",
                          )}
                        >
                          {prim.delta > 0 ? "+" : ""}
                          {(prim.delta * 100).toFixed(1)}
                        </span>
                      </div>
                      <div className="mt-1 truncate text-[10px] text-muted">
                        {m.status === "settled"
                          ? `Settled · ${m.winningOutcome ?? "—"}`
                          : m.tradable
                            ? "Tradable"
                            : m.status}
                        {m.spawnedByEvent ? ` · ${m.spawnedByEvent}` : ""}
                      </div>
                    </motion.button>
                  );
                })}
              </AnimatePresence>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
