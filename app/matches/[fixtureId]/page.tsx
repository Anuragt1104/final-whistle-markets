"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import clsx from "clsx";
import { useApiData } from "@/components/useApiData";
import { useWallet } from "@/components/WalletProvider";
import { MarketCard } from "@/components/MarketCard";
import { MicroMarketCard } from "@/components/MicroMarketCard";
import { MatchTimeline } from "@/components/MatchTimeline";
import { Celebration } from "@/components/Celebration";
import { ReplayControls } from "@/components/ReplayControls";
import { ParlaySlip } from "@/components/ParlaySlip";
import { SentimentTape } from "@/components/SentimentTape";
import { Spinner } from "@/components/ui";
import { countdown, formatUsdc, CATEGORY_TONE } from "@/lib/format";
import { postJson } from "@/components/useApiData";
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
  const { data: eng } = useApiData<{
    sentiment: { id: string; kind: string; label: string; amount: number; walletShort: string; ts: number }[];
    matchPass: { chipsLeft: number } | null;
    profile: { momentStreak: number; streakMultiplier: number } | null;
  }>(`/api/engagement?fixtureId=${fixtureId}${wallet ? `&wallet=${wallet}` : ""}`);
  const [passBusy, setPassBusy] = useState(false);
  const [passMsg, setPassMsg] = useState<string | null>(null);
  const myPositions = (posData?.positions ?? []).filter((p) => p.fixtureId === fixtureId);

  async function buyPass() {
    if (!wallet) return;
    setPassBusy(true);
    try {
      await postJson("/api/social", { action: "pass", fixtureId, wallet });
      setPassMsg("Match Pass unlocked — $30 Moment chips");
    } catch (e: any) {
      setPassMsg(e?.message ?? "Pass failed");
    } finally {
      setPassBusy(false);
    }
  }

  if (error) {
    return (
      <div className="card border-hot-400/20 bg-hot-400/5 p-6 text-sm text-hot-300">
        {error} — <Link href="/" className="underline">back to matches</Link>
      </div>
    );
  }
  if (!data) {
    return <div className="flex items-center gap-2 text-muted"><Spinner /> Loading match…</div>;
  }

  const f = data.fixture;
  const started = f.gameState >= 2;
  const micros = data.markets.filter((m) => m.kind === "micro");
  const fixedMarkets = data.markets.filter((m) => m.kind !== "micro");
  const openMoments = micros.filter((m) => m.tradable).length;

  return (
    <div className="space-y-5">
      <Celebration
        homeTeam={f.homeTeam}
        awayTeam={f.awayTeam}
        score={f.score}
        openMomentTitles={micros.filter((m) => m.tradable).map((m) => m.title)}
      />
      <div className="flex items-center justify-between">
        <Link href="/" className="text-sm text-muted hover:text-chalk">← All matches</Link>
        {wallet && posData && (
          <span className="chip border border-white/10 bg-white/5 text-muted">
            Balance <span className="font-semibold text-chalk">{formatUsdc(posData.balance)} mUSDC</span>
          </span>
        )}
      </div>

      {/* broadcast score header */}
      <section className="card overflow-hidden">
        <div className="bg-gradient-to-br from-night-700/50 to-transparent p-5">
          <div className="flex items-center justify-between">
            <span className="label">{f.competition}</span>
            <span className={clsx("chip", CATEGORY_TONE[f.category])}>
              {f.category === "live" && <span className="live-dot h-1.5 w-1.5 rounded-full bg-hot-400" />}
              {f.category === "live" ? `LIVE ${f.minute}'` : f.category === "finished" ? "FULL TIME" : "UPCOMING"}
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

      {/* MOMENTS — the signature strip. Cards slam in on the play, lock on the resolution. */}
      {micros.length > 0 && (
        <section className="rounded-2xl border border-board-500/25 bg-board-500/[0.04] p-3">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <span className="display text-lg leading-none text-board-400">MOMENTS</span>
            {openMoments > 0 && (
              <span className="chip border border-board-500/30 bg-board-500/10 text-board-400 animate-board-flash">
                {openMoments} open — call it before it locks
              </span>
            )}
            {eng?.profile && eng.profile.streakMultiplier > 1 && (
              <span className="chip border border-grass-500/30 bg-grass-500/10 text-grass-300">
                {eng.profile.streakMultiplier}× streak boost
              </span>
            )}
            {eng?.matchPass ? (
              <span className="chip border border-sky-500/25 bg-sky-500/10 text-sky-300">
                Pass · ${eng.matchPass.chipsLeft} chips left
              </span>
            ) : (
              f.category !== "finished" && wallet && (
                <button
                  onClick={buyPass}
                  disabled={passBusy}
                  className="chip border border-sky-500/25 bg-sky-500/10 text-sky-300 hover:border-sky-400/50"
                >
                  {passBusy ? "…" : "Match Pass $25 → $30 Moment chips"}
                </button>
              )
            )}
            <span className="text-xs text-muted">
              Opens on the play · locks the instant it resolves · no late calls, ever.
            </span>
          </div>
          {passMsg && <p className="mb-2 text-xs text-grass-300">{passMsg}</p>}
          <div className="flex gap-3 overflow-x-auto pb-1">
            <AnimatePresence mode="popLayout">
              {micros.map((m) => (
                <MicroMarketCard
                  key={m.marketId}
                  market={m}
                  myPositions={myPositions.filter((p) => p.marketId === m.marketId)}
                  nowClockSec={f.minute * 60}
                />
              ))}
            </AnimatePresence>
          </div>
        </section>
      )}

      <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
        <section>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Match markets</h2>
            {f.category !== "finished" && (
              <Link href="/props" className="text-xs text-sky-300 hover:underline">
                + Write your own prop
              </Link>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
            {fixedMarkets.map((m) => (
              <MarketCard key={m.marketId} market={m} myPositions={myPositions.filter((p) => p.marketId === m.marketId)} />
            ))}
          </div>
          {f.category !== "finished" && (
            <div className="mt-4">
              <ParlaySlip markets={data.markets} fixtureId={f.fixtureId} />
            </div>
          )}
        </section>
        <aside className="space-y-4">
          <SentimentTape items={eng?.sentiment ?? []} />
          {started ? (
            <MatchTimeline events={data.timeline} />
          ) : (
            <div className="card p-4 text-sm text-muted">
              <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">Kickoff</h3>
              Markets are open now. When the whistle goes, Moments start popping on the action —
              and everything settles from the TxLINE proof at full time.
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

/** A score digit that pops amber on change — the goal moment. */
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
