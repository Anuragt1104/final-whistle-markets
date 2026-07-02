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

export type FixtureCategory = "upcoming" | "live" | "finished";

export interface MarketSummaryDTO {
  marketId: string;
  title: string;
  template?: MarketTemplate;
  status: MarketStatus;
  outcomes: Outcome[];
  prices: Record<string, number>; // outcome id -> price in [0,1]
  volume: number; // base units
  change: Record<string, number>; // outcome id -> price delta since history start
  tradable: boolean;
  winningOutcome?: string;
  // Live micro-market fields (undefined for the fixed slate).
  kind?: "fixed" | "micro";
  microQuestion?: string;
  deadlineClockSec?: number;
  openedClockSec?: number;
  microParticipant?: 0 | 1 | 2;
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
