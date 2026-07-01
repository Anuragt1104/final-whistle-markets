"use client";

import Link from "next/link";
import clsx from "clsx";
import { countdown, formatCents, formatVolume, relativeKickoff, CATEGORY_TONE } from "@/lib/format";
import type { FixtureDTO } from "@/lib/dto";

export function FixtureCard({ fixture }: { fixture: FixtureDTO }) {
  const started = fixture.gameState >= 2;
  const cat = fixture.category;
  const mr = fixture.markets.find((m) => m.template === "match_result");

  return (
    <Link
      href={`/matches/${fixture.fixtureId}`}
      className="card group block p-4 transition hover:border-white/15"
    >
      <div className="flex items-center justify-between">
        <span className="label truncate">{fixture.competition}</span>
        <span className={clsx("chip", CATEGORY_TONE[cat])}>
          {cat === "live" && <span className="live-dot h-1.5 w-1.5 rounded-full bg-red-400" />}
          {cat === "live" ? `LIVE ${fixture.minute}'` : cat === "finished" ? "FINAL" : countdown(fixture.kickoffTime)}
        </span>
      </div>

      <div className="mt-3 flex items-center justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-0.5">
          <TeamRow name={fixture.homeTeam} goals={started ? fixture.score.home : undefined} />
          <TeamRow name={fixture.awayTeam} goals={started ? fixture.score.away : undefined} />
        </div>
        {!started && (
          <div className="text-right text-xs text-chalk/45">
            <div>{relativeKickoff(fixture.kickoffTime)}</div>
            <div className="text-[10px] uppercase tracking-wide">kickoff</div>
          </div>
        )}
      </div>

      {/* match-result odds teaser */}
      {mr && (
        <div className="mt-3 grid grid-cols-3 gap-1.5">
          {mr.outcomes.map((o) => {
            const win = fixture.category === "finished" && mr.winningOutcome === o.id;
            return (
              <div
                key={o.id}
                className={clsx(
                  "rounded-lg border px-2 py-1.5 text-center",
                  win ? "border-grass-500/40 bg-grass-500/10" : "border-white/10 bg-white/[0.02]",
                )}
              >
                <div className="truncate text-[10px] text-chalk/50">{shortOutcome(o.label, fixture)}</div>
                <div className="text-sm font-bold tabular-nums">{formatCents(mr.prices[o.id] ?? 0)}</div>
              </div>
            );
          })}
        </div>
      )}

      <div className="mt-3 flex items-center justify-between border-t border-white/5 pt-2 text-[11px] text-chalk/40">
        <span>{fixture.markets.length} markets</span>
        <span>Vol {formatVolume(fixture.totalVolume)} · <span className="text-grass-400 group-hover:underline">Trade →</span></span>
      </div>
    </Link>
  );
}

function shortOutcome(label: string, f: FixtureDTO): string {
  if (label.toLowerCase().includes("draw")) return "Draw";
  if (label.includes(f.homeTeam)) return f.homeTeam;
  if (label.includes(f.awayTeam)) return f.awayTeam;
  return label;
}

function TeamRow({ name, goals }: { name: string; goals?: number }) {
  return (
    <div className="flex items-center justify-between">
      <span className="truncate font-medium">{name}</span>
      {goals !== undefined && <span className="ml-2 text-lg font-bold tabular-nums">{goals}</span>}
    </div>
  );
}
