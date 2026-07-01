// Server-side DTO builders. Convert internal store entities into the client-safe
// shapes declared in lib/dto.ts.

import { getConfig, APP_VERSION } from "./config";
import { verifyValidation } from "./merkle";
import { readStat, statKeyLabel } from "./stats";
import type { Store } from "./store";
import type { Fixture, Market, Position, SettlementReceipt } from "./types";
import type {
  FixtureDTO,
  KeeperItemDTO,
  MarketDTO,
  MarketSummaryDTO,
  PositionDTO,
  ReceiptDTO,
  SourceStatusDTO,
} from "./dto";

function outcomeLabel(market: Market | undefined, outcomeId: string): string {
  return market?.outcomes.find((o) => o.id === outcomeId)?.label ?? outcomeId;
}

export function marketSummary(store: Store, m: Market): MarketSummaryDTO {
  return {
    marketId: m.marketId,
    title: m.title,
    template: m.template,
    status: m.status,
    totalPool: Object.values(m.pools).reduce((a, b) => a + b, 0),
    outcomes: m.outcomes,
    impliedProbs: store.impliedFor(m),
    winningOutcome: m.winningOutcome,
  };
}

export function marketDTO(store: Store, m: Market): MarketDTO {
  const fixture = store.getFixture(m.fixtureId)!;
  return {
    ...marketSummary(store, m),
    fixtureId: m.fixtureId,
    ruleText: m.ruleText,
    predicate: m.predicate,
    pools: m.pools,
    escrowAddress: m.escrowAddress,
    lockTime: m.lockTime,
    entryOpen: store.isEntryOpen(m),
    settlementReceiptId: m.settlementReceiptId,
    fixture: {
      homeTeam: fixture.homeTeam,
      awayTeam: fixture.awayTeam,
      status: fixture.status,
      minute: fixture.minute,
      score: fixture.score,
    },
  };
}

export function fixtureDTO(store: Store, f: Fixture): FixtureDTO {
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
    minute: f.minute,
    gameState: f.gameState,
    gameStateLabel: f.gameStateLabel,
    score: f.score,
    corners: f.corners,
    yellowCards: f.yellowCards,
    redCards: f.redCards,
    txlineSource: f.txlineSource,
    lastSeq: f.lastSeq,
    markets: store.marketsForFixture(f.fixtureId).map((m) => marketSummary(store, m)),
  };
}

export function positionDTO(store: Store, p: Position): PositionDTO {
  const m = store.getMarket(p.marketId);
  const f = store.getFixture(p.fixtureId);
  return {
    positionId: p.positionId,
    marketId: p.marketId,
    marketTitle: m?.title ?? p.marketId,
    fixtureId: p.fixtureId,
    matchName: f ? `${f.homeTeam} vs ${f.awayTeam}` : p.fixtureId,
    wallet: p.wallet,
    outcome: p.outcome,
    outcomeLabel: outcomeLabel(m, p.outcome),
    amount: p.amount,
    claimStatus: p.claimStatus,
    payout: p.payout,
    claimTx: p.claimTx,
    createdAt: p.createdAt,
  };
}

export function keeperItemDTO(store: Store, m: Market): KeeperItemDTO {
  const f = store.getFixture(m.fixtureId);
  const finalStats = f ? store.statSource(f) : undefined;
  const statKeys = m.predicate.statRefs.map((key) => ({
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
    predicateCanonical: m.predicate.canonicalString,
    statKeys,
    matchFinal: f ? ["final"].includes(f.status) : false,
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
  };
}
