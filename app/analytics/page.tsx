"use client";

import { useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { useApiData } from "@/components/useApiData";
import { Spinner, Sparkline, ChangeChip, TickerPrice, ProbBar } from "@/components/ui";
import { countdown, formatVolume } from "@/lib/format";
import type { AnalyticsDTO, AnalyticsMarketRowDTO, SourceStatusDTO } from "@/lib/dto";

interface AnalyticsResponse {
  analytics: AnalyticsDTO;
  source: SourceStatusDTO;
}

type BoardFilter = "all" | "live" | "upcoming" | "finished";

export default function AnalyticsPage() {
  const { data, loading, error } = useApiData<AnalyticsResponse>("/api/analytics");
  const [boardFilter, setBoardFilter] = useState<BoardFilter>("all");
  const a = data?.analytics;

  if (error) {
    return <div className="card border-hot-400/20 bg-hot-400/5 p-6 text-sm text-hot-300">{error}</div>;
  }
  if (!a) {
    return <div className="flex items-center gap-2 text-muted"><Spinner /> Loading market data…</div>;
  }

  const board = boardFilter === "all" ? a.board : a.board.filter((b) => b.category === boardFilter);

  return (
    <div className="space-y-6">
      {/* hero */}
      <section className="card overflow-hidden">
        <div className="bg-gradient-to-br from-night-700/50 to-transparent p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="display text-3xl leading-none">
              MARKET <span className="text-board-400">PULSE</span>
            </h1>
            <span className="chip border border-white/10 bg-white/5 text-muted">
              <span className={clsx("h-1.5 w-1.5 rounded-full", data?.source.streamConnected ? "bg-grass-400 live-dot" : "bg-chalk/30")} />
              {data?.source.mode === "live" ? "TxLINE live feed" : "TxLINE replay"} · updates on every trade &amp; feed event
            </span>
          </div>
          <p className="mt-2 max-w-2xl text-sm text-muted">
            Live view of the whole exchange: volumes, AMM liquidity, the biggest odds shifts, and
            implied win probabilities across every World Cup fixture — all repriced in real time
            from the TxLINE stream.
          </p>
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
            <HeroStat label="Total volume" value={formatVolume(a.totals.volume)} />
            <HeroStat label="Markets" value={String(a.totals.markets)} />
            <HeroStat label="Fixtures" value={String(a.totals.fixtures)} />
            <HeroStat label="Live now" value={String(a.totals.liveFixtures)} tone="text-hot-300" />
            <HeroStat label="Open moments" value={String(a.totals.openMoments)} tone="text-board-400" />
            <HeroStat label="Custom props" value={String(a.totals.customProps)} />
            <HeroStat label="Settled" value={`${a.totals.settled} / ${a.totals.receipts} receipts`} />
            <HeroStat label="Maker liquidity" value={`$${Math.round(a.totals.liquiditySubsidy).toLocaleString()}`} sub="Σ b·ln(N)" />
          </div>
        </div>
      </section>

      {/* movers + volume leaders */}
      <div className="grid gap-5 lg:grid-cols-2">
        <section className="card p-4">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted">
            Biggest odds shifts
          </h2>
          {a.movers.length === 0 ? (
            <p className="text-sm text-muted">No price movement yet — trade something.</p>
          ) : (
            <div className="space-y-2">
              {a.movers.map((r) => <MarketRow key={r.marketId} row={r} showChange />)}
            </div>
          )}
        </section>

        <section className="card p-4">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted">
            Volume leaders
          </h2>
          <div className="space-y-2">
            {a.volumeLeaders.map((r) => <MarketRow key={r.marketId} row={r} />)}
          </div>
        </section>
      </div>

      {/* implied probability board */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">
            Implied probability board — match result ({board.length})
          </h2>
          <div className="flex gap-1 rounded-xl border border-white/10 bg-night-800/70 p-1">
            {(["all", "live", "upcoming", "finished"] as BoardFilter[]).map((t) => (
              <button
                key={t}
                onClick={() => setBoardFilter(t)}
                className={clsx(
                  "rounded-lg px-3 py-1 text-xs capitalize transition",
                  boardFilter === t ? "bg-white/10 text-chalk" : "text-muted hover:text-chalk",
                )}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        <div className="card divide-y divide-white/5">
          <div className="hidden grid-cols-[1fr_100px_repeat(3,72px)_90px] gap-2 px-4 py-2 text-[11px] uppercase tracking-wide text-muted sm:grid">
            <span>Match</span><span>Probabilities</span>
            <span className="text-right">Home</span><span className="text-right">Draw</span><span className="text-right">Away</span>
            <span className="text-right">Volume</span>
          </div>
          {board.map((b) => (
            <Link
              key={b.fixtureId}
              href={`/matches/${b.fixtureId}`}
              className="grid grid-cols-[1fr_repeat(3,56px)] items-center gap-2 px-4 py-2.5 transition hover:bg-white/[0.03] sm:grid-cols-[1fr_100px_repeat(3,72px)_90px]"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-medium">{b.matchName}</span>
                  {b.category === "live" && (
                    <span className="chip shrink-0 border border-hot-400/25 bg-hot-400/15 text-[10px] text-hot-300">
                      <span className="live-dot h-1 w-1 rounded-full bg-hot-400" /> {b.minute}' · {b.score.home}–{b.score.away}
                    </span>
                  )}
                </div>
                <span className="text-[11px] text-muted">
                  {b.category === "upcoming" ? `kicks off in ${countdown(b.kickoffTime)}` : b.category === "finished" ? `FT ${b.score.home}–${b.score.away}` : "in play"}
                </span>
              </div>
              <div className="hidden sm:block">
                <ProbBar
                  segments={[
                    { id: "home", label: b.homeTeam, pct: b.home, tone: "bg-grass-500/70" },
                    { id: "draw", label: "Draw", pct: b.draw, tone: "bg-white/25" },
                    { id: "away", label: b.awayTeam, pct: b.away, tone: "bg-sky-500/60" },
                  ]}
                />
              </div>
              <span className="text-right text-sm font-semibold"><TickerPrice price={b.home} /></span>
              <span className="text-right text-sm font-semibold text-chalk/70"><TickerPrice price={b.draw} /></span>
              <span className="text-right text-sm font-semibold"><TickerPrice price={b.away} /></span>
              <span className="hidden text-right text-xs text-muted sm:block">{formatVolume(b.volume)}</span>
            </Link>
          ))}
          {board.length === 0 && (
            <div className="p-8 text-center text-sm text-muted">No {boardFilter} fixtures.</div>
          )}
        </div>
      </section>

      {loading && <div className="flex justify-center"><Spinner /></div>}
    </div>
  );
}

function HeroStat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2">
      <div className="label">{label}</div>
      <div className={clsx("text-sm font-semibold leading-tight sm:text-base", tone)}>{value}</div>
      {sub && <div className="text-[10px] text-muted/60">{sub}</div>}
    </div>
  );
}

function MarketRow({ row, showChange }: { row: AnalyticsMarketRowDTO; showChange?: boolean }) {
  const price = row.prices[row.primaryOutcome] ?? 0;
  return (
    <Link
      href={`/matches/${row.fixtureId}`}
      className="flex items-center gap-3 rounded-xl border border-white/5 bg-white/[0.02] px-3 py-2 transition hover:border-white/15"
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-medium">{row.title}</span>
          {row.kind === "micro" && <span className="chip shrink-0 border border-board-500/30 bg-board-500/10 text-[10px] text-board-400">⚡ moment</span>}
          {row.kind === "custom" && <span className="chip shrink-0 border border-sky-500/25 bg-sky-500/10 text-[10px] text-sky-300">custom prop</span>}
        </div>
        <div className="truncate text-[11px] text-muted">
          {row.matchName} · liquidity b={row.b} · {formatVolume(row.volume)} vol
        </div>
      </div>
      <Sparkline series={row.primarySeries} width={72} height={22} />
      <div className="flex w-20 flex-col items-end">
        <span className="text-sm font-bold"><TickerPrice price={price} /></span>
        {showChange && <ChangeChip delta={row.change} />}
      </div>
    </Link>
  );
}
