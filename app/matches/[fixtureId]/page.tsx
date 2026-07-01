"use client";

import { useParams } from "next/navigation";
import Link from "next/link";
import { useApiData } from "@/components/useApiData";
import { useWallet } from "@/components/WalletProvider";
import { MarketCard } from "@/components/MarketCard";
import { MatchTimeline } from "@/components/MatchTimeline";
import { ReplayControls } from "@/components/ReplayControls";
import { StatusBadge, Spinner } from "@/components/ui";
import { relativeKickoff } from "@/lib/format";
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
  const { data, loading, error } = useApiData<MatchResponse>(`/api/fixtures/${fixtureId}`);
  const { data: posData } = useApiData<{ positions: PositionDTO[] }>(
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
    return (
      <div className="flex items-center gap-2 text-chalk/50">
        <Spinner /> Loading match…
      </div>
    );
  }

  const f = data.fixture;
  const started = f.gameState >= 2;

  return (
    <div className="space-y-5">
      <Link href="/" className="text-sm text-chalk/50 hover:text-chalk">
        ← All fixtures
      </Link>

      {/* Match header */}
      <section className="card overflow-hidden">
        <div className="bg-gradient-to-br from-pitch-600/40 to-transparent p-5">
          <div className="flex items-center justify-between">
            <span className="label">{f.competition}</span>
            <StatusBadge status={f.status} />
          </div>
          <div className="mt-3 grid grid-cols-3 items-center gap-2">
            <div className="text-right">
              <div className="text-xl font-bold">{f.homeTeam}</div>
            </div>
            <div className="text-center">
              {started ? (
                <div className="text-4xl font-black tabular-nums">
                  {f.score.home}
                  <span className="px-2 text-chalk/30">:</span>
                  {f.score.away}
                </div>
              ) : (
                <div className="text-sm text-chalk/50">
                  {relativeKickoff(f.kickoffTime)}
                </div>
              )}
              <div className="mt-1 text-xs text-chalk/50">
                {f.status === "live" ? `${f.minute}' · ${f.gameStateLabel}` : f.gameStateLabel}
              </div>
            </div>
            <div className="text-left">
              <div className="text-xl font-bold">{f.awayTeam}</div>
            </div>
          </div>

          {/* mini stats */}
          <div className="mt-4 grid grid-cols-3 gap-2 text-center text-xs">
            <MiniStat label="Corners" home={f.corners.home} away={f.corners.away} />
            <MiniStat label="Yellow" home={f.yellowCards.home} away={f.yellowCards.away} />
            <MiniStat label="Red" home={f.redCards.home} away={f.redCards.away} />
          </div>
        </div>
      </section>

      {data.hasReplay && <ReplayControls fixtureId={f.fixtureId} replay={data.replay} />}

      <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
        <section>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-chalk/60">Markets</h2>
            {loading && <Spinner />}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
            {data.markets.map((m) => (
              <MarketCard
                key={m.marketId}
                market={m}
                myPositions={myPositions.filter((p) => p.marketId === m.marketId)}
              />
            ))}
          </div>
        </section>

        <aside>
          <MatchTimeline events={data.timeline} />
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
