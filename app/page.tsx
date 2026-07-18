"use client";

import Link from "next/link";
import { useMemo } from "react";
import { useApiData } from "@/components/useApiData";
import { ReplayVault } from "@/components/ReplayVault";
import { countdown, formatVolume } from "@/lib/format";
import type { FixtureDTO, SourceStatusDTO } from "@/lib/dto";

interface FixturesResponse {
  fixtures: FixtureDTO[];
  source: SourceStatusDTO;
}

function resultMarket(fixture: FixtureDTO) {
  return fixture.markets.find((market) => market.template === "match_result") ?? fixture.markets[0];
}

export default function LobbyPage() {
  const { data, loading, error } = useApiData<FixturesResponse>("/api/fixtures");
  const fixtures = useMemo(() => (data?.fixtures ?? []).slice().sort((a, b) => {
    const order = { live: 0, upcoming: 1, finished: 2 };
    return order[a.category] - order[b.category] || a.kickoffTime - b.kickoffTime;
  }), [data]);
  const featured = fixtures.find((fixture) => fixture.category === "live") ?? fixtures.find((fixture) => fixture.category === "upcoming") ?? fixtures[0];
  const market = featured ? resultMarket(featured) : undefined;
  const channelFixtures = useMemo(() => {
    const active = fixtures.filter((fixture) => fixture.category !== "finished");
    const replayIds = new Set(["18192996", "18202701", "18193785", "18222446"]);
    const replayFinals = fixtures.filter((fixture) => replayIds.has(fixture.fixtureId));
    const otherFinals = fixtures.filter((fixture) => fixture.category === "finished" && !replayIds.has(fixture.fixtureId)).slice(-2);
    return [...active, ...replayFinals, ...otherFinals].filter((fixture, index, list) => list.findIndex((item) => item.fixtureId === fixture.fixtureId) === index).slice(0, 8);
  }, [fixtures]);
  const totalVolume = fixtures.reduce((sum, fixture) => sum + fixture.totalVolume, 0);
  const depth = fixtures.flatMap((fixture) => fixture.markets).reduce((sum, item) => sum + item.liquidityDepth, 0);

  return (
    <div className="lobby-command">
      <div className="score-ribbon" aria-label="World Cup scoreboard">
        <span className="ribbon-label">WORLD CUP / MARKET FEED</span>
        <div className="ribbon-track">
          {[...fixtures, ...fixtures].map((fixture, index) => (
            <span key={`${fixture.fixtureId}-${index}`}>
              <small>{fixture.category === "live" ? `${fixture.minute}' LIVE` : fixture.category.toUpperCase()}</small>
              <b>{fixture.homeTeam}</b> {fixture.score.home}—{fixture.score.away} <b>{fixture.awayTeam}</b>
            </span>
          ))}
          {!fixtures.length && <span><small>CHANNEL</small><b>SYNCING TXLINE FIXTURES</b></span>}
        </div>
      </div>

      {featured && market ? (
        <section className="featured-channel">
          <div className="featured-copy">
            <div className="featured-state"><span /> {featured.category === "live" ? `LIVE / ${featured.minute}'` : `NEXT / ${countdown(featured.kickoffTime)}`}</div>
            <span className="eyebrow">FEATURED EXCHANGE / {featured.competition}</span>
            <h1><span>{featured.homeTeam}</span><b>{featured.score.home}</b><i>—</i><b>{featured.score.away}</b><span>{featured.awayTeam}</span></h1>
            <p>One match. Every material event becomes a tradable branch. TxLINE consensus anchors the reference; the exchange price belongs to traders.</p>
            <Link className="enter-exchange" href={`/matches/${featured.fixtureId}`}>
              ENTER EXCHANGE <span>→</span>
            </Link>
          </div>
          <div className="featured-market">
            <header><span>REFERENCE / EXCHANGE</span><small>{market.pricingSource?.toUpperCase() ?? "MODEL PRIOR"}</small></header>
            {market.outcomes.map((outcome) => {
              const price = market.prices[outcome.id] ?? 0;
              const reference = market.referencePrices?.[outcome.id];
              return (
                <div className="featured-price" key={outcome.id}>
                  <span>{outcome.label}</span><strong>{Math.round(price * 100)}<i>¢</i></strong>
                  <span className="price-bar"><i style={{ width: `${price * 100}%` }} /></span>
                  <small>{reference === undefined ? "NO TXLINE MARKET" : `TXLINE ${Math.round(reference * 100)}¢`}</small>
                </div>
              );
            })}
            <footer><span>TRADED {formatVolume(market.volume)}</span><span>DEPTH {formatVolume(market.liquidityDepth)}</span></footer>
          </div>
          <div className="stadium-light stadium-light-a" /><div className="stadium-light stadium-light-b" />
        </section>
      ) : (
        <section className="featured-channel featured-loading"><h1>{loading ? "TUNING THE LIVE CHANNEL" : "NO FIXTURE ON AIR"}</h1>{error && <p>{error}</p>}</section>
      )}

      <section className="exchange-readout">
        <div><small>ACTUAL TRADED VOLUME</small><strong>{formatVolume(totalVolume)}</strong></div>
        <div><small>LIQUIDITY DEPTH</small><strong>{formatVolume(depth)}</strong></div>
        <div><small>UPSTREAM</small><strong>{data?.source.mode === "live" ? "TXLINE LIVE" : "REPLAY READY"}</strong></div>
        <div><small>PROOF ROUTE</small><strong>TXORACLE / SOLANA</strong></div>
      </section>

      <section className="fixture-board">
        <div className="section-rule"><div><span className="eyebrow">CHANNEL SELECTOR</span><h2>MATCH BOARD</h2></div><p>Compact prices are exchange mids. References remain display-only.</p></div>
        <div className="fixture-rows">
          {channelFixtures.map((fixture) => {
            const rowMarket = resultMarket(fixture);
            return (
              <Link className="fixture-row" href={`/matches/${fixture.fixtureId}`} key={fixture.fixtureId}>
                <span className={`fixture-state fixture-${fixture.category}`}>{fixture.category === "live" ? `${fixture.minute}'` : fixture.category}</span>
                <span className="fixture-team"><b>{fixture.homeTeam}</b><small>v</small><b>{fixture.awayTeam}</b></span>
                <span className="fixture-score">{fixture.score.home}—{fixture.score.away}</span>
                <span className="fixture-prices">
                  {(rowMarket?.outcomes ?? []).slice(0, 3).map((outcome) => <i key={outcome.id}><small>{outcome.label}</small>{Math.round((rowMarket?.prices[outcome.id] ?? 0) * 100)}¢</i>)}
                </span>
                <span className="fixture-volume"><small>TRADED</small>{formatVolume(fixture.totalVolume)}</span>
                <span className="fixture-arrow">→</span>
              </Link>
            );
          })}
        </div>
      </section>

      <ReplayVault />

      <section className="provenance-strip">
        <div><span>01</span><small>CONSENSUS</small><strong>STABLEPRICE</strong></div><i />
        <div><span>02</span><small>EVENT TRUTH</small><strong>SCORE STREAM</strong></div><i />
        <div><span>03</span><small>OUTCOME PROOF</small><strong>TXORACLE CPI</strong></div>
      </section>
    </div>
  );
}
