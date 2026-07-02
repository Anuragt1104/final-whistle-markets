// Server-side DTO builders. Convert internal store entities into the client-safe
// shapes declared in lib/dto.ts.

import { getConfig, APP_VERSION, USDC_UNIT } from "./config";
import { verifyValidation } from "./merkle";
import { readStat, statKeyLabel } from "./stats";
import type { Store } from "./store";
import type { Fixture, Market, Position, SettlementReceipt } from "./types";
import type {
  FixtureDTO,
  KeeperItemDTO,
  MarketDTO,
  MarketSummaryDTO,
  PortfolioDTO,
  PositionDTO,
  ReceiptDTO,
  SourceStatusDTO,
} from "./dto";

function outcomeLabel(market: Market | undefined, outcomeId: string): string {
  return market?.outcomes.find((o) => o.id === outcomeId)?.label ?? outcomeId;
}

function priceChange(market: Market, prices: Record<string, number>): Record<string, number> {
  const first = market.priceHistory[0]?.p ?? prices;
  const change: Record<string, number> = {};
  for (const o of market.outcomes) change[o.id] = (prices[o.id] ?? 0) - (first[o.id] ?? 0);
  return change;
}

export function marketSummary(store: Store, m: Market): MarketSummaryDTO {
  const prices = store.impliedFor(m);
  return {
    marketId: m.marketId,
    title: m.title,
    template: m.template,
    status: m.status,
    outcomes: m.outcomes,
    prices,
    volume: m.volume,
    change: priceChange(m, prices),
    tradable: store.isTradable(m),
    winningOutcome: m.winningOutcome,
    kind: m.kind,
    microQuestion: m.micro?.question,
    deadlineClockSec: m.micro?.deadlineClockSec,
    openedClockSec: m.micro?.openedClockSec,
    microParticipant: m.micro?.participant,
  };
}

export function marketDTO(store: Store, m: Market): MarketDTO {
  const fixture = store.getFixture(m.fixtureId)!;
  return {
    ...marketSummary(store, m),
    fixtureId: m.fixtureId,
    ruleText: m.ruleText,
    predicate: m.predicate,
    b: m.b,
    escrowAddress: m.escrowAddress,
    lockTime: m.lockTime,
    history: m.priceHistory,
    settlementReceiptId: m.settlementReceiptId,
    fixture: {
      homeTeam: fixture.homeTeam,
      awayTeam: fixture.awayTeam,
      status: fixture.status,
      category: store.fixtureCategory(fixture),
      minute: fixture.minute,
      score: fixture.score,
    },
  };
}

export function fixtureDTO(store: Store, f: Fixture): FixtureDTO {
  const markets = store.marketsForFixture(f.fixtureId);
  return {
    fixtureId: f.fixtureId,
    competition: f.competition,
    competitionId: f.competitionId,
    homeTeam: f.homeTeam,
    awayTeam: f.awayTeam,
    homeTeamId: f.homeTeamId,
    awayTeamId: f.awayTeamId,
    kickoffTime: f.kickoffTime,
    status: f.status,
    category: store.fixtureCategory(f),
    minute: f.minute,
    gameState: f.gameState,
    gameStateLabel: f.gameStateLabel,
    score: f.score,
    corners: f.corners,
    yellowCards: f.yellowCards,
    redCards: f.redCards,
    txlineSource: f.txlineSource,
    lastSeq: f.lastSeq,
    markets: markets.map((m) => marketSummary(store, m)),
    totalVolume: markets.reduce((a, m) => a + m.volume, 0),
  };
}

export function positionDTO(store: Store, p: Position): PositionDTO {
  const m = store.getMarket(p.marketId);
  const f = store.getFixture(p.fixtureId);
  const price = m ? store.impliedFor(m)[p.outcome] ?? 0 : 0;
  const settled = m?.status === "settled";
  const won = settled && m?.winningOutcome === p.outcome;
  const claimed = p.claimStatus === "claimed";
  // Value = 0 once redeemed (it's cash now); redemption if settled-unclaimed;
  // else mark-to-market at the current price. Prevents double-counting net worth.
  const currentValue = claimed
    ? 0
    : settled
      ? won
        ? Math.round(p.shares * USDC_UNIT)
        : 0
      : Math.round(p.shares * price * USDC_UNIT);
  // Realized P&L for a redeemed winner; unrealized otherwise.
  const pnl = claimed ? (p.payout ?? 0) - p.costBasis : currentValue - p.costBasis;
  return {
    positionId: p.positionId,
    marketId: p.marketId,
    marketTitle: m?.title ?? p.marketId,
    fixtureId: p.fixtureId,
    matchName: f ? `${f.homeTeam} vs ${f.awayTeam}` : p.fixtureId,
    wallet: p.wallet,
    outcome: p.outcome,
    outcomeLabel: outcomeLabel(m, p.outcome),
    shares: p.shares,
    costBasis: p.costBasis,
    currentPrice: price,
    currentValue,
    pnl,
    claimStatus: p.claimStatus,
    payout: p.payout,
    claimTx: p.claimTx,
    marketStatus: m?.status ?? "open",
    winningOutcome: m?.winningOutcome,
    createdAt: p.createdAt,
  };
}

export function portfolioDTO(store: Store, wallet: string): PortfolioDTO {
  const positions = store.positionsForWallet(wallet).map((p) => positionDTO(store, p));
  const positionsValue = positions.reduce((a, p) => a + p.currentValue, 0);
  const totalPnl = positions.reduce((a, p) => a + p.pnl, 0);
  const balance = store.getBalance(wallet);
  return {
    wallet,
    balance,
    positions,
    positionsValue,
    totalPnl,
    netWorth: balance + positionsValue,
  };
}

export function keeperItemDTO(store: Store, m: Market): KeeperItemDTO {
  const f = store.getFixture(m.fixtureId);
  const finalStats = f ? store.statSource(f) : undefined;
  const statKeys = (m.predicate?.statRefs ?? []).map((key) => ({
    key,
    label: statKeyLabel(key),
    value: finalStats ? readStat(finalStats, key) : undefined,
  }));
  return {
    marketId: m.marketId,
    fixtureId: m.fixtureId,
    matchName: f ? `${f.homeTeam} vs ${f.awayTeam}` : m.fixtureId,
    title: m.title,
    ruleText: m.ruleText,
    status: m.status,
    predicateCanonical: m.predicate?.canonicalString ?? "",
    statKeys,
    matchFinal: f ? f.status === "final" : false,
    error: store.settleError(m.marketId),
  };
}

export function receiptDTO(store: Store, r: SettlementReceipt): ReceiptDTO {
  const m = store.getMarket(r.marketId);
  const f = store.getFixture(r.fixtureId);
  const verification = verifyValidation(r.validation, r.merkleRoot);
  return {
    ...r,
    outcomeLabel: outcomeLabel(m, r.winningOutcome),
    homeTeam: f?.homeTeam ?? "Home",
    awayTeam: f?.awayTeam ?? "Away",
    verification,
  };
}

export function sourceStatusDTO(store: Store): SourceStatusDTO {
  const cfg = getConfig();
  const s = store.source.status();
  return {
    mode: s.mode,
    baseUrl: s.baseUrl,
    configured: s.configured,
    detail: s.detail,
    settlementMode: cfg.settlementMode,
    txoracleProgramId: cfg.txoracleProgramId,
    fwmProgramId: cfg.fwmProgramId,
    cluster: cfg.solanaCluster,
    appVersion: APP_VERSION,
    liveLoading: store.liveLoading,
    liveError: store.liveError,
    streamConnected: store.streamConnected,
  };
}
