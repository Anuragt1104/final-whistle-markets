"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useApiData } from "@/components/useApiData";
import { useWallet } from "@/components/WalletProvider";
import { EventRail, type TimelineEvent } from "@/components/EventRail";
import { LivingGraph } from "@/components/LivingGraph";
import { TradeDock } from "@/components/TradeDock";
import { TrustRail } from "@/components/TrustRail";
import { ReplayControls } from "@/components/ReplayControls";
import { countdown } from "@/lib/format";
import type { FixtureDTO, MarketDTO, PositionDTO, ReplayStateDTO } from "@/lib/dto";
import type { CuratorDecision, NewsSignal } from "@/lib/marketCurator";
import type { ReplayCheckpoint } from "@/lib/replayCheckpoints";

interface MatchResponse {
  fixture: FixtureDTO;
  markets: MarketDTO[];
  timeline: TimelineEvent[];
  hasReplay: boolean;
  replay: ReplayStateDTO;
  curator: CuratorDecision | null;
  news: NewsSignal[];
  replayMeta: {
    capturedAt: string;
    hash: string;
    checkpoints: ReplayCheckpoint[];
    stablePriceAvailable: boolean;
  } | null;
}

export default function MatchPage() {
  const { fixtureId } = useParams<{ fixtureId: string }>();
  const { wallet } = useWallet();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const { data, error, refetch } = useApiData<MatchResponse>(`/api/fixtures/${fixtureId}`);
  const { data: portfolio } = useApiData<{ positions: PositionDTO[]; balance: number }>(wallet ? `/api/positions?wallet=${wallet}` : null);
  const select = useCallback((marketId: string) => setSelectedId(marketId), []);
  const positions = useMemo(() => (portfolio?.positions ?? []).filter((position) => position.fixtureId === fixtureId), [fixtureId, portfolio]);

  if (error) return <div className="command-error"><strong>CHANNEL UNAVAILABLE</strong><p>{error}</p><Link href="/exchange">Return to match board</Link></div>;
  if (!data) return <div className="channel-loader"><span /> TUNING EXCHANGE CHANNEL</div>;

  const fixture = data.fixture;
  const selected = data.markets.find((market) => market.marketId === selectedId) ?? data.markets.find((market) => market.tradable) ?? data.markets[0] ?? null;
  const started = fixture.gameState >= 2;
  const referenceMarket = data.markets.find((market) => market.template === "match_result");

  return (
    <div className="match-command">
      <div className="match-utility"><Link href="/exchange">← MATCH BOARD</Link><span>FIXTURE {fixture.fixtureId}</span><span>{fixture.txlineSource === "live" ? "AUTHENTICATED LIVE" : "CAPTURED REPLAY"}</span></div>
      <section className="command-scoreboard">
        <div className="scoreboard-team scoreboard-home"><small>HOME</small><strong>{fixture.homeTeam}</strong></div>
        <div className="scoreboard-score">
          <span className={fixture.category === "live" ? "live-beacon" : ""}>{fixture.category === "live" ? "LIVE" : fixture.category === "finished" ? "FULL TIME" : "NEXT"}</span>
          {started ? <div><b>{fixture.score.home}</b><i>—</i><b>{fixture.score.away}</b></div> : <div className="kickoff-countdown">{countdown(fixture.kickoffTime)}</div>}
          <small>{fixture.minute}&apos; / {fixture.gameStateLabel}</small>
        </div>
        <div className="scoreboard-team scoreboard-away"><small>AWAY</small><strong>{fixture.awayTeam}</strong></div>
        <div className="scoreboard-stats">
          <span><small>CORNERS</small>{fixture.corners.home} / {fixture.corners.away}</span>
          <span><small>YELLOW</small>{fixture.yellowCards.home} / {fixture.yellowCards.away}</span>
          <span><small>RED</small>{fixture.redCards.home} / {fixture.redCards.away}</span>
          <span><small>SEQ</small>{fixture.lastSeq || "—"}</span>
        </div>
      </section>

      <div className="mobile-event-ticker">
        {(data.timeline.length ? data.timeline.slice(0, 12) : [{ seq: 0, minute: 0, label: "AWAITING OBSERVED EVENT", score: { home: 0, away: 0 } }]).map((event) => <span key={event.seq}>{event.minute === null ? "FT" : `${event.minute}'`} {event.label}</span>)}
      </div>

      {data.hasReplay && fixture.txlineSource === "replay" && <ReplayControls fixtureId={fixture.fixtureId} replay={data.replay} currentSeq={fixture.lastSeq} meta={data.replayMeta} onCheckpointApplied={refetch} />}

      <section className="intelligence-strip" aria-label="Market curator status">
        <div><small>CURATOR</small><strong>{data.curator ? data.curator.context.phase.replaceAll("_", " ") : "ARMED / AWAITING EVENT"}</strong></div>
        <div><small>INTENSITY</small><strong>{data.curator ? Math.round(data.curator.context.intensity * 100) : 0}</strong></div>
        <div><small>TENSION</small><strong>{data.curator ? Math.round(data.curator.context.tension * 100) : 0}</strong></div>
        <div><small>FEED COVERAGE</small><strong>{data.curator ? `${Math.round(data.curator.context.resolvability * 100)}%` : "WAITING"}</strong></div>
        <div><small>FRONTIER</small><strong>{data.curator ? `${data.curator.openNow.length} OPEN / ${data.curator.upcoming.length} WATCH` : "0 OPEN"}</strong></div>
        <div title={data.news.map((item) => `${item.source}: ${item.title}`).join("\n")}><small>NEWS SIGNALS</small><strong>{data.news.length ? `${data.news.length} VERIFIED LINKS` : "NONE / NO EFFECT"}</strong></div>
      </section>

      <div className="match-grid">
        <EventRail events={data.timeline} />
        <LivingGraph fixtureId={fixture.fixtureId} markets={data.markets} selectedId={selected?.marketId ?? null} onSelect={select} />
        <TradeDock market={selected} positions={positions.filter((position) => position.marketId === selected?.marketId)} balance={portfolio?.balance} onClose={() => setSelectedId(null)} />
      </div>

      <TrustRail fixtureId={fixture.fixtureId} finalSeq={fixture.finalSeq} finalitySource={fixture.finalitySource} source={fixture.txlineSource} />

      <div className="market-ticker" aria-label="Market prices">
        <span>MARKET TAPE</span><div>{[...data.markets, ...data.markets].slice(0, 20).map((market, index) => {
          const outcome = market.outcomes[0]; const price = outcome ? market.prices[outcome.id] ?? 0 : 0;
          return <i key={`${market.marketId}-${index}`}><b>{market.title}</b> {Math.round(price * 100)}¢ <small>{market.change[outcome?.id ?? ""] >= 0 ? "+" : ""}{((market.change[outcome?.id ?? ""] ?? 0) * 100).toFixed(1)}</small></i>;
        })}</div>
      </div>
      {referenceMarket && <p className="market-disclosure">EXCHANGE MID MOVES WITH LMSR TRADES. TXLINE STABLEPRICE REMAINS A DISPLAY-ONLY REFERENCE AND NEVER REWRITES AN OPEN POSITION.</p>}
    </div>
  );
}
