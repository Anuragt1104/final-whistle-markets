"use client";

import { useState } from "react";
import clsx from "clsx";
import { useApiData } from "@/components/useApiData";
import { FixtureCard } from "@/components/FixtureCard";
import { Spinner } from "@/components/ui";
import { formatVolume } from "@/lib/format";
import type { FixtureDTO, SourceStatusDTO } from "@/lib/dto";

interface FixturesResponse {
  fixtures: FixtureDTO[];
  source: SourceStatusDTO;
}

type Filter = "all" | "live" | "upcoming" | "finished";
const TABS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "live", label: "Live" },
  { id: "upcoming", label: "Upcoming" },
  { id: "finished", label: "Finished" },
];

const ORDER: Record<string, number> = { live: 0, upcoming: 1, finished: 2 };

export default function LobbyPage() {
  const { data, loading, error } = useApiData<FixturesResponse>("/api/fixtures");
  const [filter, setFilter] = useState<Filter>("all");

  const fixtures = (data?.fixtures ?? [])
    .slice()
    .sort((a, b) =>
      ORDER[a.category] !== ORDER[b.category]
        ? ORDER[a.category] - ORDER[b.category]
        : a.kickoffTime - b.kickoffTime,
    );
  const shown = filter === "all" ? fixtures : fixtures.filter((f) => f.category === filter);

  const totalVol = fixtures.reduce((a, f) => a + f.totalVolume, 0);
  const liveCount = fixtures.filter((f) => f.category === "live").length;
  const marketCount = fixtures.reduce((a, f) => a + f.markets.length, 0);

  return (
    <div className="space-y-6">
      <section className="card overflow-hidden">
        <div className="bg-gradient-to-br from-grass-600/20 via-pitch-700/10 to-transparent p-5">
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Trade the World Cup</h1>
          <p className="mt-1 max-w-2xl text-sm text-chalk/70">
            Buy and sell shares on match results, goals and corners — prices move live like a real
            exchange. Every market settles from a verifiable TxLINE proof.
            <span className="text-grass-400"> No black-box outcomes.</span>
          </p>
          <div className="mt-4 flex flex-wrap gap-2 text-xs">
            <Stat label="24h volume" value={formatVolume(totalVol)} />
            <Stat label="Live now" value={String(liveCount)} tone="text-red-300" />
            <Stat label="Open markets" value={String(marketCount)} />
            {data?.source && (
              <Stat label="Data" value={`TxLINE ${data.source.mode === "live" ? "live" : "replay"}`} />
            )}
          </div>
        </div>
      </section>

      {/* filter tabs */}
      <div className="flex items-center justify-between">
        <div className="flex gap-1 rounded-xl border border-white/10 bg-pitch-800/60 p-1">
          {TABS.map((t) => {
            const n = t.id === "all" ? fixtures.length : fixtures.filter((f) => f.category === t.id).length;
            return (
              <button
                key={t.id}
                onClick={() => setFilter(t.id)}
                className={clsx(
                  "rounded-lg px-3 py-1.5 text-sm transition",
                  filter === t.id ? "bg-white/10 text-chalk" : "text-chalk/50 hover:text-chalk",
                )}
              >
                {t.label} <span className="text-chalk/30">{n}</span>
              </button>
            );
          })}
        </div>
        {loading && <Spinner />}
      </div>

      {error && <div className="card border-red-500/20 bg-red-500/5 p-4 text-sm text-red-300">{error}</div>}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((f) => (
          <FixtureCard key={f.fixtureId} fixture={f} />
        ))}
      </div>

      {!loading && shown.length === 0 && (
        <div className="card p-8 text-center text-sm text-chalk/50">No {filter} fixtures right now.</div>
      )}
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <span className="chip border border-white/10 bg-white/5">
      <span className="text-chalk/50">{label}</span>
      <span className={clsx("font-semibold", tone ?? "text-chalk")}>{value}</span>
    </span>
  );
}
