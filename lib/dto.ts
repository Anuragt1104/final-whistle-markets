// Client-safe DTO types (no server-only imports). Shared by API routes and
// React components.

import type {
  ClaimStatus,
  MarketStatus,
  MarketTemplate,
  Outcome,
  Predicate,
  SettlementReceipt,
} from "./types";

export interface MarketSummaryDTO {
  marketId: string;
  title: string;
  template: MarketTemplate;
  status: MarketStatus;
  totalPool: number;
  outcomes: Outcome[];
  impliedProbs: Record<string, number>;
  winningOutcome?: string;
}

export interface MarketDTO extends MarketSummaryDTO {
  fixtureId: string;
  ruleText: string;
  predicate: Predicate;
  pools: Record<string, number>;
  escrowAddress: string;
  lockTime: number;
  entryOpen: boolean;
  settlementReceiptId?: string;
  fixture: {
    homeTeam: string;
    awayTeam: string;
    status: string;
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
  amount: number;
  claimStatus: ClaimStatus;
  payout?: number;
  claimTx?: string;
  createdAt: number;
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
}
