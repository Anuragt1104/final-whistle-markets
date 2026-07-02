"use client";

import Link from "next/link";
import { motion } from "framer-motion";
import clsx from "clsx";
import { TickerPrice } from "./ui";
import { countdown, formatVolume, CATEGORY_TONE } from "@/lib/format";
import type { FixtureDTO } from "@/lib/dto";

export function FixtureCard({ fixture, index = 0 }: { fixture: FixtureDTO; index?: number }) {
  const started = fixture.gameState >= 2;
  const cat = fixture.category;
  const mr = fixture.markets.find((m) => m.template === "match_result");
  const liveMoments = fixture.markets.filter((m) => m.kind === "micro" && m.tradable).length;

  return (
    <motion.div
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: Math.min(index * 0.04, 0.3), duration: 0.3 }}
    >
      <Link
        href={`/matches/${fixture.fixtureId}`}
        className={clsx(
          "card group block p-4 transition hover:border-white/15",
          cat === "live" && "border-hot-400/25",
        )}
      >
        <div className="flex items-center justify-between">
          <span className="label truncate">{fixture.competition}</span>
          <span className={clsx("chip", CATEGORY_TONE[cat])}>
            {cat === "live" && <span className="live-dot h-1.5 w-1.5 rounded-full bg-hot-400" />}
            {cat === "live" ? `LIVE ${fixture.minute}'` : cat === "finished" ? "FT" : countdown(fixture.kickoffTime)}
          </span>
        </div>

        {/* broadcast-style scoreline */}
        <div className="mt-3 space-y-1">
          <TeamRow name={fixture.homeTeam} goals={started ? fixture.score.home : undefined} live={cat === "live"} />
          <TeamRow name={fixture.awayTeam} goals={started ? fixture.score.away : undefined} live={cat === "live"} />
        </div>

        {/* match-result prices */}
        {mr && (
          <div className="mt-3 grid grid-cols-3 gap-1.5">
            {mr.outcomes.map((o) => {
              const win = cat === "finished" && mr.winningOutcome === o.id;
              return (
                <div
                  key={o.id}
                  className={clsx(
                    "rounded-lg border px-2 py-1.5 text-center",
                    win ? "border-grass-500/40 bg-grass-500/10" : "border-white/10 bg-white/[0.02]",
                  )}
                >
                  <div className="truncate text-[10px] text-muted">{shortOutcome(o.label, fixture)}</div>
                  <div className="text-sm font-bold">
                    <TickerPrice price={mr.prices[o.id] ?? 0} />
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="mt-3 flex items-center justify-between border-t border-white/5 pt-2 text-[11px] text-muted">
          <span>
            {liveMoments > 0 ? (
              <span className="font-semibold text-board-400">⚡ {liveMoments} live moment{liveMoments > 1 ? "s" : ""}</span>
            ) : (
              `${fixture.markets.length} markets`
            )}
          </span>
          <span>
            Vol {formatVolume(fixture.totalVolume)} · <span className="text-grass-400 group-hover:underline">Open →</span>
          </span>
        </div>
      </Link>
    </motion.div>
  );
}

function shortOutcome(label: string, f: FixtureDTO): string {
  if (label.toLowerCase().includes("draw")) return "Draw";
  if (label.includes(f.homeTeam)) return f.homeTeam;
  if (label.includes(f.awayTeam)) return f.awayTeam;
  return label;
}

function TeamRow({ name, goals, live }: { name: string; goals?: number; live?: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <span className="truncate text-[15px] font-semibold">{name}</span>
      {goals !== undefined && (
        <motion.span
          key={goals}
          initial={live ? { scale: 1.5, color: "#FFB800" } : false}
          animate={{ scale: 1, color: "#F2F5F9" }}
          transition={{ type: "spring", stiffness: 300, damping: 18 }}
          className="display ml-2 text-2xl leading-none tabular-nums"
        >
          {goals}
        </motion.span>
      )}
    </div>
  );
}
