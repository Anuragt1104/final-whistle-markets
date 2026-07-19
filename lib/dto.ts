// Client-safe DTO types (no server-only imports). Shared by API routes and
// React components.

import type {
  ClaimStatus,
  MarketStatus,
  MarketTemplate,
  Outcome,
  PricePoint,
  Predicate,
  SettlementReceipt,
} from "./types";
import type { CuratorDecision, NewsSignal } from "./marketCurator";
import type { ProjectedTimelineEvent } from "./timelineProjection";

export type FixtureCategory = "upcoming" | "live" | "finished";

export interface MarketSummaryDTO {
  marketId: string;
  title: string;
  template?: MarketTemplate;
  status: MarketStatus;
  outcomes: Outcome[];
  prices: Record<string, number>; // outcome id -> price in [0,1]
  volume: number;
  revision: number;
  liquidityDepth: number;
  pricingSource?: string;
  referencePrices?: Record<string, number>;
  change: Record<string, number>; // outcome id -> price delta since history start
  tradable: boolean;
  winningOutcome?: string;
  // "fixed" = standard slate, "micro" = live moment, "custom" = user prop, "macro" = tournament.
  kind?: "fixed" | "micro" | "custom" | "macro";
  /** Wallet that authored a custom prop market. */
  creator?: string;
  microQuestion?: string;
  deadlineClockSec?: number;
  openedClockSec?: number;
  microParticipant?: 0 | 1 | 2;
  graphNodeKind?: string;
  parentMarketId?: string;
  spawnedByEvent?: string;
  impossible?: boolean;
}

export interface MarketDTO extends MarketSummaryDTO {
  fixtureId: string;
  ruleText: string;
  predicate?: Predicate;
  b: number;
  escrowAddress: string;
  lockTime: number;
  history: PricePoint[];
  settlementReceiptId?: string;
  fixture: {
    homeTeam: string;
    awayTeam: string;
    status: string;
    category: FixtureCategory;
    minute: number;
    score: { home: number; away: number };
  };
}

export interface FixtureDTO {
  fixtureId: string;
  competition: string;
  competitionId: number;
  homeTeam: string;
  awayTeam: string;
  homeTeamId: number;
  awayTeamId: number;
  kickoffTime: number;
  status: string;
  category: FixtureCategory;
  minute: number;
  gameState: number;
  gameStateLabel: string;
  score: { home: number; away: number };
  corners: { home: number; away: number };
  yellowCards: { home: number; away: number };
  redCards: { home: number; away: number };
  txlineSource: "replay" | "live";
  lastSeq: number;
  finalSeq?: number;
  finalPeriod?: number;
  finalitySource?: string;
  markets: MarketSummaryDTO[];
  totalVolume: number;
}

export interface PositionDTO {
  positionId: string;
  marketId: string;
  marketTitle: string;
  fixtureId: string;
  matchName: string;
  wallet: string;
  outcome: string;
  outcomeLabel: string;
  shares: number;
  costBasis: number; // base units
  currentPrice: number; // [0,1]
  currentValue: number; // base units (shares * price, or payout if settled)
  pnl: number; // base units
  claimStatus: ClaimStatus;
  payout?: number;
  claimTx?: string;
  marketStatus: MarketStatus;
  winningOutcome?: string;
  createdAt: number;
}

export interface PortfolioDTO {
  wallet: string;
  balance: number; // base units
  positions: PositionDTO[];
  positionsValue: number;
  totalPnl: number;
  netWorth: number; // balance + positionsValue
}

export interface KeeperItemDTO {
  marketId: string;
  fixtureId: string;
  matchName: string;
  title: string;
  ruleText: string;
  status: MarketStatus;
  predicateCanonical: string;
  statKeys: { key: number; label: string; value?: number }[];
  matchFinal: boolean;
  error?: string;
}

export interface VerificationDTO {
  ok: boolean;
  stage1StatToEvent: boolean;
  stage1Stat2ToEvent: boolean | null;
  stage2EventToSubtree: boolean;
  stage3SummaryToRoot: boolean;
  reconstructedRoot: string;
  expectedRoot: string;
}

export interface ReceiptDTO extends SettlementReceipt {
  outcomeLabel: string;
  homeTeam: string;
  awayTeam: string;
  verification: VerificationDTO;
}

// ── Analytics (market viewer dashboard) ─────────────────────────────────────

export interface AnalyticsMarketRowDTO {
  marketId: string;
  fixtureId: string;
  matchName: string;
  category: FixtureCategory;
  title: string;
  kind?: "fixed" | "micro" | "custom" | "macro";
  template?: MarketTemplate;
  status: MarketStatus;
  volume: number; // base units
  b: number; // LMSR liquidity parameter
  maxSubsidy: number; // b·ln(N) — worst-case maker loss (escrow seed), whole mUSDC
  outcomes: Outcome[];
  prices: Record<string, number>;
  primaryOutcome: string;
  primarySeries: number[]; // sparkline of the primary outcome price
  change: number; // primary outcome price delta since history start
  kickoffTime: number;
}

export interface AnalyticsBoardRowDTO {
  fixtureId: string;
  matchName: string;
  homeTeam: string;
  awayTeam: string;
  category: FixtureCategory;
  kickoffTime: number;
  minute: number;
  score: { home: number; away: number };
  home: number; // implied probabilities from the match_result AMM
  draw: number;
  away: number;
  volume: number; // fixture total, base units
}

export interface AnalyticsDTO {
  totals: {
    volume: number; // base units, all markets
    markets: number;
    fixtures: number;
    liveFixtures: number;
    openMoments: number;
    customProps: number;
    settled: number;
    receipts: number;
    liquiditySubsidy: number; // Σ b·ln(N) across unsettled markets, whole mUSDC
  };
  movers: AnalyticsMarketRowDTO[];
  volumeLeaders: AnalyticsMarketRowDTO[];
  board: AnalyticsBoardRowDTO[];
}

export interface ReplayStateDTO {
  fixtureId: string | null;
  playing: boolean;
  speed: number;
  clock: number;
  cursor: number;
  totalEvents: number;
  finished: boolean;
}

export interface SourceStatusDTO {
  mode: "replay" | "live";
  baseUrl?: string;
  configured: boolean;
  detail: string;
  settlementMode: "off_chain" | "on_chain";
  txoracleProgramId: string;
  fwmProgramId: string;
  cluster: string;
  appVersion: string;
  liveLoading: boolean;
  liveError: string | null;
  /** True when the real-time TxLINE scores SSE stream is connected. */
  streamConnected: boolean;
}

export interface ExchangeEventDTO {
  eventId: number;
  runtimeId: string;
  topic: "scoreboard" | "market" | "graph" | "trade" | "replay" | "proof" | "source" | "state";
  fixtureId?: string;
  marketId?: string;
  walletId?: string;
  seq?: number;
  revision: number;
  occurredAt: number;
  patch: {
    fixture?: Omit<FixtureDTO, "markets">;
    markets?: MarketDTO[];
    market?: MarketDTO;
    replay?: ReplayStateDTO;
    source?: SourceStatusDTO;
    curator?: CuratorDecision | null;
    news?: NewsSignal[];
    timelineEvent?: ProjectedTimelineEvent;
  };
}
