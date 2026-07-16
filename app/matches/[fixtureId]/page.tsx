"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { motion } from "framer-motion";
import clsx from "clsx";
import { useApiData } from "@/components/useApiData";
import { useWallet } from "@/components/WalletProvider";
import { MarketCard } from "@/components/MarketCard";
import { MicroMarketCard } from "@/components/MicroMarketCard";
import { MatchTimeline } from "@/components/MatchTimeline";
import { Celebration } from "@/components/Celebration";
import { ReplayControls } from "@/components/ReplayControls";
import { MarketGraph } from "@/components/MarketGraph";
import { VolatilityTape } from "@/components/VolatilityTape";
import { Spinner } from "@/components/ui";
import { countdown, formatUsdc, CATEGORY_TONE } from "@/lib/format";
import type { FixtureDTO, MarketDTO, PositionDTO, ReplayStateDTO } from "@/lib/dto";

interface MatchResponse {
  fixture: FixtureDTO;
  markets: MarketDTO[];
  priceJumps?: {
    id: string;
    marketId: string;
    marketTitle: string;
    outcome: string;
    from: number;
    to: number;
    eventLabel: string;
    minute: number;
    ts: number;
  }[];
  timeline: { seq: number; minute: number; label: string; gameState: number; score: { home: number; away: number } }[];
  hasReplay: boolean;
  replay: ReplayStateDTO;
}

export default function MatchPage() {
  const { fixtureId } = useParams<{ fixtureId: string }>();
  const { wallet } = useWallet();
  const [admin, setAdmin] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    const on =
      new URLSearchParams(window.location.search).get("admin") === "1" ||
      localStorage.getItem("fwm.admin") === "1";
    if (new URLSearchParams(window.location.search).get("admin") === "1") {
      localStorage.setItem("fwm.admin", "1");
    }
    setAdmin(on);
  }, []);

  const { data, error } = useApiData<MatchResponse>(`/api/fixtures/${fixtureId}`);
  const { data: posData } = useApiData<{ positions: PositionDTO[]; balance: number }>(
    wallet ? `/api/positions?wallet=${wallet}` : null,
  );
  const myPositions = (posData?.positions ?? []).filter((p) => p.fixtureId === fixtureId);

  const openPnl = useMemo(() => {
    return myPositions
      .filter((p) => p.claimStatus === "open")
      .reduce((a, p) => a + p.pnl, 0);
  }, [myPositions]);

  if (error) {
    return (
      <div className="card border-hot-400/20 bg-hot-400/5 p-6 text-sm text-hot-300">
        {error} —{" "}
        <Link href="/" className="underline">
          back to markets
        </Link>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="flex items-center gap-2 text-muted">
        <Spinner /> Loading exchange…
      </div>
    );
  }

  const f = data.fixture;
  const started = f.gameState >= 2;
  const micros = data.markets.filter((m) => m.kind === "micro");
  const selected = data.markets.find((m) => m.marketId === selectedId) ?? null;
  const openNodes = data.markets.filter((m) => m.tradable).length;

  return (
    <div className="space-y-5">
      <Celebration
        homeTeam={f.homeTeam}
        awayTeam={f.awayTeam}
        score={f.score}
        openMomentTitles={micros.filter((m) => m.tradable).map((m) => m.title)}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href="/" className="text-sm text-muted hover:text-chalk">
          ← All markets
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          {wallet && posData && (
            <>
              <span className="chip border border-white/10 bg-white/5 text-muted">
                Cash <span className="font-semibold text-chalk">{formatUsdc(posData.balance)} mUSDC</span>
              </span>
              <span
                className={clsx(
                  "chip border border-white/10 bg-white/5",
                  openPnl >= 0 ? "text-grass-300" : "text-hot-300",
                )}
              >
                Unrealized{" "}
                <span className="font-semibold">
                  {openPnl >= 0 ? "+" : ""}
                  {formatUsdc(openPnl)}
                </span>
              </span>
            </>
          )}
        </div>
      </div>

      <section className="card overflow-hidden">
        <div className="bg-gradient-to-br from-night-700/50 to-transparent p-5">
          <div className="flex items-center justify-between">
            <span className="label">{f.competition}</span>
            <span className={clsx("chip", CATEGORY_TONE[f.category])}>
              {f.category === "live" && <span className="live-dot h-1.5 w-1.5 rounded-full bg-hot-400" />}
              {f.category === "live"
                ? `LIVE ${f.minute}'`
                : f.category === "finished"
                  ? "FULL TIME"
                  : "UPCOMING"}
            </span>
          </div>
          <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-3 sm:gap-6">
            <div className="display text-right text-2xl leading-tight sm:text-4xl">{f.homeTeam}</div>
            <div className="text-center">
              {started ? (
                <div className="display flex items-baseline gap-2 text-5xl leading-none sm:text-7xl">
                  <ScoreDigit value={f.score.home} />
                  <span className="text-muted/40">–</span>
                  <ScoreDigit value={f.score.away} />
                </div>
              ) : (
                <div>
                  <div className="display text-3xl text-board-400 sm:text-5xl">{countdown(f.kickoffTime)}</div>
                  <div className="label mt-1">to kickoff</div>
                </div>
              )}
              <div className="mt-1.5 text-xs text-muted">
                {f.category === "live" ? `${f.minute}' · ${f.gameStateLabel}` : f.gameStateLabel}
                {openNodes > 0 && ` · ${openNodes} nodes trading`}
              </div>
            </div>
            <div className="display text-left text-2xl leading-tight sm:text-4xl">{f.awayTeam}</div>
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

      <MarketGraph
        markets={data.markets}
        selectedId={selectedId}
        onSelect={(id) => setSelectedId(id)}
      />

      <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
        <section className="space-y-4">
          {selected ? (
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Trade ticket</h2>
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  className="text-xs text-muted hover:text-chalk"
                >
                  Clear
                </button>
              </div>
              {selected.kind === "micro" ? (
                <MicroMarketCard
                  market={selected}
                  myPositions={myPositions.filter((p) => p.marketId === selected.marketId)}
                  nowClockSec={f.minute * 60}
                />
              ) : (
                <MarketCard
                  market={selected}
                  myPositions={myPositions.filter((p) => p.marketId === selected.marketId)}
                />
              )}
            </div>
          ) : (
            <div className="card p-5 text-sm text-muted">
              Select a node on the living graph to open a buy/sell ticket. Exit mid-play when the tape
              moves — this is an exchange, not a sportsbook.
            </div>
          )}

          {micros.filter((m) => m.tradable).length > 0 && (
            <div>
              <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">
                Streaming nodes
              </h2>
              <div className="flex gap-3 overflow-x-auto pb-1">
                {micros
                  .filter((m) => m.tradable || m.status === "locked" || m.status === "settled")
                  .slice(0, 8)
                  .map((m) => (
                    <MicroMarketCard
                      key={m.marketId}
                      market={m}
                      myPositions={myPositions.filter((p) => p.marketId === m.marketId)}
                      nowClockSec={f.minute * 60}
                    />
                  ))}
              </div>
            </div>
          )}
        </section>

        <aside className="space-y-4">
          <VolatilityTape items={data.priceJumps ?? []} onSelectMarket={setSelectedId} />
          {started ? (
            <MatchTimeline events={data.timeline} />
          ) : (
            <div className="card p-4 text-sm text-muted">
              <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">Pre-kick</h3>
              Root markets are already tradable. At whistle, event nodes spawn into the graph and
              stream-settle as TxLINE proves each play.
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

function ScoreDigit({ value }: { value: number }) {
  return (
    <motion.span
      key={value}
      initial={{ scale: 1.6, color: "#FFB800" }}
      animate={{ scale: 1, color: "#F2F5F9" }}
      transition={{ type: "spring", stiffness: 260, damping: 16 }}
      className="tabular-nums"
    >
      {value}
    </motion.span>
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
