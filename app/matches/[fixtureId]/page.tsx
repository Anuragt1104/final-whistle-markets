"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import clsx from "clsx";
import { useApiData } from "@/components/useApiData";
import { useWallet } from "@/components/WalletProvider";
import { MarketCard } from "@/components/MarketCard";
import { MicroMarketCard } from "@/components/MicroMarketCard";
import { MatchTimeline } from "@/components/MatchTimeline";
import { ReplayControls } from "@/components/ReplayControls";
import { Spinner } from "@/components/ui";
import { countdown, formatUsdc, CATEGORY_TONE } from "@/lib/format";
import type { FixtureDTO, MarketDTO, PositionDTO, ReplayStateDTO } from "@/lib/dto";

interface MatchResponse {
  fixture: FixtureDTO;
  markets: MarketDTO[];
  timeline: { seq: number; minute: number; label: string; gameState: number; score: { home: number; away: number } }[];
  hasReplay: boolean;
  replay: ReplayStateDTO;
}

export default function MatchPage() {
  const { fixtureId } = useParams<{ fixtureId: string }>();
  const { wallet } = useWallet();
  const [admin, setAdmin] = useState(false);

  // Admin/historical replay is opt-in (?admin=1) — hidden from the main product.
  useEffect(() => {
    const on = new URLSearchParams(window.location.search).get("admin") === "1"
      || localStorage.getItem("fwm.admin") === "1";
    if (new URLSearchParams(window.location.search).get("admin") === "1") localStorage.setItem("fwm.admin", "1");
    setAdmin(on);
  }, []);

  const { data, error } = useApiData<MatchResponse>(`/api/fixtures/${fixtureId}`);
  const { data: posData } = useApiData<{ positions: PositionDTO[]; balance: number }>(
    wallet ? `/api/positions?wallet=${wallet}` : null,
  );
  const myPositions = (posData?.positions ?? []).filter((p) => p.fixtureId === fixtureId);

  if (error) {
    return (
      <div className="card border-red-500/20 bg-red-500/5 p-6 text-sm text-red-300">
        {error} — <Link href="/" className="underline">back to markets</Link>
      </div>
    );
  }
  if (!data) {
    return <div className="flex items-center gap-2 text-chalk/50"><Spinner /> Loading match…</div>;
  }

  const f = data.fixture;
  const started = f.gameState >= 2;
  const micros = data.markets.filter((m) => m.kind === "micro");
  const fixedMarkets = data.markets.filter((m) => m.kind !== "micro");

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <Link href="/" className="text-sm text-chalk/50 hover:text-chalk">← All fixtures</Link>
        {wallet && posData && (
          <span className="chip border border-white/10 bg-white/5 text-chalk/70">
            Balance <span className="font-semibold text-chalk">{formatUsdc(posData.balance)} mUSDC</span>
          </span>
        )}
      </div>

      {/* header */}
      <section className="card overflow-hidden">
        <div className="bg-gradient-to-br from-pitch-600/40 to-transparent p-5">
          <div className="flex items-center justify-between">
            <span className="label">{f.competition}</span>
            <span className={clsx("chip", CATEGORY_TONE[f.category])}>
              {f.category === "live" && <span className="live-dot h-1.5 w-1.5 rounded-full bg-red-400" />}
              {f.category === "live" ? `LIVE ${f.minute}'` : f.category === "finished" ? "FULL TIME" : "UPCOMING"}
            </span>
          </div>
          <div className="mt-3 grid grid-cols-3 items-center gap-2">
            <div className="text-right text-xl font-bold">{f.homeTeam}</div>
            <div className="text-center">
              {started ? (
                <div className="text-4xl font-black tabular-nums">
                  {f.score.home}<span className="px-2 text-chalk/30">:</span>{f.score.away}
                </div>
              ) : (
                <div>
                  <div className="text-2xl font-bold text-grass-300">{countdown(f.kickoffTime)}</div>
                  <div className="text-[10px] uppercase tracking-wide text-chalk/40">to kickoff</div>
                </div>
              )}
              <div className="mt-1 text-xs text-chalk/50">
                {f.category === "live" ? `${f.minute}' · ${f.gameStateLabel}` : f.gameStateLabel}
              </div>
            </div>
            <div className="text-left text-xl font-bold">{f.awayTeam}</div>
          </div>
          {started && (
            <div className="mt-4 grid grid-cols-3 gap-2 text-center text-xs">
              <MiniStat label="Corners" home={f.corners.home} away={f.corners.away} />
              <MiniStat label="Yellow" home={f.yellowCards.home} away={f.yellowCards.away} />
              <MiniStat label="Red" home={f.redCards.home} away={f.redCards.away} />
            </div>
          )}
        </div>
      </section>

      {admin && data.hasReplay && <ReplayControls fixtureId={f.fixtureId} replay={data.replay} />}

      {/* Live now — event-driven micro-markets that open on the action and lock the instant it resolves. */}
      {micros.length > 0 && (
        <section className="rounded-2xl border border-red-500/20 bg-red-500/[0.04] p-3">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <span className="chip bg-red-500/20 text-red-300 text-[11px]">
              <span className="live-dot h-1.5 w-1.5 rounded-full bg-red-400" /> Live now
            </span>
            <span className="text-xs text-chalk/50">
              Markets that open on the play and lock the instant it resolves — no trading once the outcome is known.
            </span>
          </div>
          <div className="flex gap-3 overflow-x-auto pb-1">
            {micros.map((m) => (
              <MicroMarketCard
                key={m.marketId}
                market={m}
                myPositions={myPositions.filter((p) => p.marketId === m.marketId)}
                nowClockSec={f.minute * 60}
              />
            ))}
          </div>
        </section>
      )}

      <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
        <section>
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-chalk/60">Markets</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
            {fixedMarkets.map((m) => (
              <MarketCard key={m.marketId} market={m} myPositions={myPositions.filter((p) => p.marketId === m.marketId)} />
            ))}
          </div>
        </section>
        <aside className="space-y-4">
          {started ? (
            <MatchTimeline events={data.timeline} />
          ) : (
            <div className="card p-4 text-sm text-chalk/50">
              <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-chalk/60">Kickoff</h3>
              Markets are open now. Trading stays open through the match and closes at full time, when
              every market settles from the TxLINE proof.
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

function MiniStat({ label, home, away }: { label: string; home: number; away: number }) {
  return (
    <div className="rounded-lg bg-white/5 px-2 py-1.5">
      <div className="flex items-center justify-between">
        <span className="font-semibold tabular-nums">{home}</span>
        <span className="label">{label}</span>
        <span className="font-semibold tabular-nums">{away}</span>
      </div>
    </div>
  );
}
