"use client";

import { useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import clsx from "clsx";
import { useApiData } from "@/components/useApiData";
import { FixtureCard } from "@/components/FixtureCard";
import { Spinner } from "@/components/ui";
import { countdown, formatVolume } from "@/lib/format";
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
  const liveMatch = fixtures.find((f) => f.category === "live");
  const nextUp = fixtures.find((f) => f.category === "upcoming");
  const openMoments = fixtures.reduce(
    (a, f) => a + f.markets.filter((m) => m.kind === "micro" && m.tradable).length,
    0,
  );

  return (
    <div className="space-y-6">
      {/* ── Broadcast hero: the match itself is the headline ── */}
      <section className="card overflow-hidden">
        <div className="relative bg-gradient-to-br from-night-700/60 via-night-800/30 to-transparent p-6">
          {liveMatch ? (
            <Link href={`/matches/${liveMatch.fixtureId}`} className="group block">
              <div className="flex items-center gap-2">
                <span className="chip bg-hot-400/15 text-hot-300 border border-hot-400/25">
                  <span className="live-dot h-1.5 w-1.5 rounded-full bg-hot-400" /> LIVE {liveMatch.minute}'
                </span>
                {openMoments > 0 && (
                  <span className="chip border border-board-500/30 bg-board-500/10 text-board-400 animate-board-flash">
                    {openMoments} live node{openMoments > 1 ? "s" : ""} trading
                  </span>
                )}
              </div>
              <div className="display mt-3 flex flex-wrap items-baseline gap-x-4 text-4xl leading-none sm:text-6xl">
                <span>{liveMatch.homeTeam}</span>
                <span className="text-board-400">
                  {liveMatch.score.home}–{liveMatch.score.away}
                </span>
                <span>{liveMatch.awayTeam}</span>
              </div>
              <p className="mt-3 max-w-2xl text-sm text-muted">
                The living market graph is repricing on every TxLINE event. Buy and sell mid-play —
                settle from a Merkle proof.{" "}
                <span className="text-grass-400 group-hover:underline">Open the exchange →</span>
              </p>
            </Link>
          ) : (
            <>
              <h1 className="display text-4xl leading-none sm:text-6xl">
                Trade the <span className="text-board-400">living graph</span>
              </h1>
              <p className="mt-3 max-w-2xl text-sm text-muted">
                High-frequency sports exchange for the World Cup. Markets spawn and settle as the
                match unfolds — trade probabilities, exit mid-play for P&amp;L, unlock escrow via
                trustless TxLINE CPI on Solana.{" "}
                <span className="text-grass-400">Not a sportsbook. An exchange.</span>
              </p>
              {nextUp && (
                <Link
                  href={`/matches/${nextUp.fixtureId}`}
                  className="mt-4 inline-flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2.5 transition hover:border-white/20"
                >
                  <span className="label">Next kickoff</span>
                  <span className="font-semibold">
                    {nextUp.homeTeam} v {nextUp.awayTeam}
                  </span>
                  <span className="display text-xl text-board-400">{countdown(nextUp.kickoffTime)}</span>
                </Link>
              )}
            </>
          )}

          <div className="mt-5 flex flex-wrap gap-2 text-xs">
            <Stat label="24h volume" value={formatVolume(totalVol)} />
            <Stat label="Live now" value={String(fixtures.filter((f) => f.category === "live").length)} tone="text-hot-300" />
            <Stat label="Markets" value={String(fixtures.reduce((a, f) => a + f.markets.length, 0))} />
            {data?.source && (
              <Stat label="Data" value={`TxLINE ${data.source.mode === "live" ? "live" : "replay"}`} />
            )}
            <Link href="/analytics" className="chip border border-white/10 bg-white/5 text-muted transition hover:border-white/25">
              Exchange pulse →
            </Link>
            <Link href="/keeper" className="chip border border-grass-500/25 bg-grass-500/10 text-grass-300 transition hover:border-grass-500/50">
              Keeper settle →
            </Link>
            <Link href="/verify" className="chip border border-sky-500/25 bg-sky-500/10 text-sky-300 transition hover:border-sky-500/50">
              Proof lab →
            </Link>
          </div>
        </div>
      </section>

      {/* filter tabs */}
      <div className="flex items-center justify-between">
        <div className="flex gap-1 rounded-xl border border-white/10 bg-night-800/70 p-1">
          {TABS.map((t) => {
            const n = t.id === "all" ? fixtures.length : fixtures.filter((f) => f.category === t.id).length;
            return (
              <button
                key={t.id}
                onClick={() => setFilter(t.id)}
                className={clsx(
                  "rounded-lg px-3 py-1.5 text-sm transition",
                  filter === t.id ? "bg-white/10 text-chalk" : "text-muted hover:text-chalk",
                )}
              >
                {t.label} <span className="text-muted/60">{n}</span>
              </button>
            );
          })}
        </div>
        {loading && <Spinner />}
      </div>

      {error && <div className="card border-hot-400/20 bg-hot-400/5 p-4 text-sm text-hot-300">{error}</div>}

      <motion.div layout className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((f, i) => (
          <FixtureCard key={f.fixtureId} fixture={f} index={i} />
        ))}
      </motion.div>

      {!loading && shown.length === 0 && (
        <div className="card p-8 text-center text-sm text-muted">No {filter} fixtures right now.</div>
      )}
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <span className="chip border border-white/10 bg-white/5">
      <span className="text-muted">{label}</span>
      <span className={clsx("font-semibold", tone ?? "text-chalk")}>{value}</span>
    </span>
  );
}
