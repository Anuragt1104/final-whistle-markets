"use client";

import Link from "next/link";
import { StatusBadge } from "./ui";
import { relativeKickoff } from "@/lib/format";
import type { FixtureDTO } from "@/lib/dto";

export function FixtureCard({ fixture }: { fixture: FixtureDTO }) {
  const started = fixture.gameState >= 2;
  const openMarkets = fixture.markets.filter((m) => m.status === "open").length;
  const settledMarkets = fixture.markets.filter((m) => m.status === "settled").length;

  return (
    <Link
      href={`/matches/${fixture.fixtureId}`}
      className="card group block p-4 transition hover:border-white/15"
    >
      <div className="flex items-center justify-between">
        <span className="label">{fixture.competition}</span>
        <StatusBadge status={fixture.status} />
      </div>

      <div className="mt-3 flex items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <TeamRow name={fixture.homeTeam} goals={started ? fixture.score.home : undefined} />
          <TeamRow name={fixture.awayTeam} goals={started ? fixture.score.away : undefined} />
        </div>
        <div className="text-right">
          {fixture.status === "live" ? (
            <div className="text-red-300">
              <div className="text-lg font-bold leading-none">{fixture.minute}'</div>
              <div className="text-[10px] uppercase tracking-wide">{fixture.gameStateLabel}</div>
            </div>
          ) : fixture.status === "final" ? (
            <div className="text-chalk/60">
              <div className="text-sm font-semibold">FT</div>
            </div>
          ) : (
            <div className="text-chalk/50">
              <div className="text-sm">{relativeKickoff(fixture.kickoffTime)}</div>
              <div className="text-[10px] uppercase tracking-wide">kickoff</div>
            </div>
          )}
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between border-t border-white/5 pt-3 text-xs text-chalk/50">
        <span>{fixture.markets.length} markets</span>
        <span>
          {settledMarkets > 0 && <span className="text-chalk/40">{settledMarkets} settled · </span>}
          <span className="text-grass-400 group-hover:underline">
            {openMarkets > 0 ? `${openMarkets} open →` : "View →"}
          </span>
        </span>
      </div>
    </Link>
  );
}

function TeamRow({ name, goals }: { name: string; goals?: number }) {
  return (
    <div className="flex items-center justify-between">
      <span className="truncate font-medium">{name}</span>
      {goals !== undefined && <span className="ml-2 text-lg font-bold tabular-nums">{goals}</span>}
    </div>
  );
}
