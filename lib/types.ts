// ─────────────────────────────────────────────────────────────────────────────
// Shared domain types for Final Whistle Markets.
//
// The model is "predicate-first": a market is a human-readable wrapper around a
// canonical predicate that resolves deterministically from TxLINE score stats.
// ─────────────────────────────────────────────────────────────────────────────

export type FixtureStatus =
  | "upcoming"
  | "open"
  | "locked"
  | "live"
  | "final";

export type MarketStatus =
  | "open" // accepting positions
  | "locked" // kickoff / lock time passed
  | "live" // match in progress
  | "settlement_ready" // match final, proof can be fetched
  | "proof_pending" // settlement attempted, proof not yet available
  | "settled"; // outcome resolved, payouts claimable

/** Comparison operators supported by the predicate engine and the on-chain validateStat. */
export type Comparison = ">" | ">=" | "==" | "<" | "<=";

/** How two stat references are combined before comparison. `single` ignores stat2. */
export type StatCombinator = "single" | "add" | "subtract";

export type MarketTemplate =
  | "match_result"
  | "total_goals_over"
  | "team_total_goals"
  | "both_teams_to_score"
  | "corners_over"
  | "first_to_score"
  | "custom_prop"
  | "tournament_winner"
  | "make_final";

/**
 * A canonical, deterministic settlement rule.
 *
 * `statRefs` are TxLINE composite stat keys (see lib/stats.ts): key = period*1000 + base.
 * The engine computes `combine(stat1, stat2) <comparison> threshold`. For multi-outcome
 * markets (match_result, both_teams_to_score) the engine has bespoke logic and
 * `winnerMapping` documents the outcome→condition relationship in plain language.
 */
export interface Predicate {
  type: MarketTemplate;
  fixtureId: string;
  /** Composite TxLINE stat keys, e.g. [1, 2] = full-match goals for p1 & p2. */
  statRefs: number[];
  combinator: StatCombinator;
  comparison: Comparison;
  threshold: number;
  period: "full_time";
  /** outcomeId -> human readable condition */
  winnerMapping: Record<string, string>;
  /** Stable, machine-comparable string used in receipts and hashing. */
  canonicalString: string;
}

export interface Outcome {
  id: string; // e.g. "home", "yes"
  label: string; // e.g. "Brazil to win"
}

export interface Fixture {
  fixtureId: string;
  competitionId: number;
  competition: string;
  homeTeamId: number;
  homeTeam: string;
  awayTeamId: number;
  awayTeam: string;
  kickoffTime: number; // unix seconds
  status: FixtureStatus;
  txlineSource: "replay" | "live";
  // Live, normalized match state (updated by the ingestor / replay engine).
  minute: number;
  gameState: number; // TxLINE game phase id (1..19)
  gameStateLabel: string;
  score: { home: number; away: number };
  corners: { home: number; away: number };
  yellowCards: { home: number; away: number };
  redCards: { home: number; away: number };
  // Latest TxLINE score-event sequence number observed for this fixture.
  lastSeq: number;
  /** Sequence of the observed finalisation record (required for settlement). */
  finalSeq?: number;
  /** Score-record period at finality (legacy FT or TxLINE period 100). */
  finalPeriod?: number;
  /** How finality was observed. */
  finalitySource?: "status_5" | "game_finalised" | "period_100" | "replay" | "synthetic";
  /**
   * Which side scored first, tracked from the live event/replay stream.
   * undefined = no goal seen yet OR order not observable (snapshot-only load
   * where both teams scored) — first_to_score voids in the latter case.
   */
  firstScorer?: "home" | "away";
}

export interface PricePoint {
  t: number; // unix seconds
  p: Record<string, number>; // outcome id -> price in [0,1]
  /** exchange = LMSR mid; reference = TxLINE StablePrice marker (display only). */
  source?: "exchange" | "reference";
}

/** Where opening LMSR probabilities came from. */
export type PricingSource = "stableprice" | "model_prior" | "neutral" | "news_adjusted" | "synthetic_seed";

/**
 * A normalized TxLINE score event — the single input to the live micro-market
 * reducer (store.ingestEvent). Produced from either a replay timeline or a live
 * SSE frame. `stats` uses TxLINE composite keys (period*1000 + base).
 */
export interface MatchEvent {
  fixtureId: string;
  seq: number;
  tsMs: number;
  clockSec: number;
  clockRunning: boolean;
  action: string;
  participant: 0 | 1 | 2; // 1=home, 2=away, 0=neutral/none
  statusId: number; // 1..4 in-play, 5=full time
  stats: Record<number, number>; // composite key -> value
  gameState?: number; // optional replay hint (1..5)
}

/** Ephemeral, event-triggered micro-market state (penalty, corner, VAR, …). */
export interface MicroMarketMeta {
  rule: string; // trigger rule name
  question: string;
  participant: 0 | 1 | 2; // side the market is about
  openedSeq: number;
  openedClockSec: number;
  deadlineClockSec: number; // openedClockSec + windowSec
  baselineStats: Record<number, number>; // stats snapshot at open
  lockSeq?: number;
  resolvedOutcome?: "yes" | "no";
}

/** Branch kind in the Living Market Graph UI. */
export type GraphNodeKind =
  | "root"
  | "result"
  | "goals"
  | "corners"
  | "cards"
  | "var"
  | "penalties"
  | "next"
  | "props"
  | "meso";

export interface Market {
  marketId: string;
  fixtureId: string;
  template?: MarketTemplate; // undefined for micro-markets
  title: string;
  ruleText: string; // plain-language rule
  outcomes: Outcome[];
  predicate?: Predicate; // undefined for micro-markets (event-resolved)
  lockTime: number; // unix seconds, normally = kickoff
  status: MarketStatus;
  // LMSR automated market maker state (see lib/amm.ts).
  q: Record<string, number>; // share quantities per outcome
  b: number; // liquidity parameter
  /** Real fills only (buy/sell). Prefer this over `volume` for analytics. */
  tradedVolume: number;
  /** Seeded book depth (synthetic opening liquidity) — not real trading. */
  liquidityDepth: number;
  /** @deprecated Use tradedVolume. Kept as alias of tradedVolume for DTOs. */
  volume: number;
  /** Monotonic optimistic-concurrency revision; advances once per fill. */
  revision?: number;
  priceHistory: PricePoint[]; // sampled for sparklines / 24h change
  pricingSource?: PricingSource;
  /** Latest TxLINE StablePrice consensus (display-only reference, not LMSR). */
  referencePrices?: Record<string, number>;
  escrowAddress: string; // PDA (real on-chain) or simulated address
  settlementReceiptId?: string;
  winningOutcome?: string;
  createdAt: number;
  // "fixed" = standard slate, "micro" = live moment, "custom" = user prop, "macro" = tournament.
  kind?: "fixed" | "micro" | "custom" | "macro";
  micro?: MicroMarketMeta;
  /** Wallet that authored a custom prop / insurance policy market. */
  creator?: string;
  /** Living Market Graph: parent market that spawned this node (recursive chains). */
  parentMarketId?: string;
  /** Event that minted this node, e.g. "goal@12" or "red@55". */
  spawnedByEvent?: string;
  /** Visual branch in the Living Market Graph. */
  graphNodeKind?: GraphNodeKind;
  /** Dimmed / non-tradable because reality made the branch impossible (e.g. 0–0 after a goal). */
  impossible?: boolean;
}

/** Price jump keyed to a TxLINE event — the trade-tape primitive. */
export interface PriceJump {
  id: string;
  fixtureId: string;
  marketId: string;
  marketTitle: string;
  outcome: string;
  from: number;
  to: number;
  eventLabel: string;
  minute: number;
  ts: number;
}

/** Same-game parlay: product of independent LMSR legs, settles when all legs settle. */
export interface ParlayLeg {
  marketId: string;
  outcome: string;
  label: string;
  entryPrice: number; // implied at placement [0,1]
}

export type ParlayStatus = "open" | "won" | "lost" | "claimed" | "void";

export interface Parlay {
  parlayId: string;
  wallet: string;
  fixtureId: string;
  legs: ParlayLeg[];
  stake: number; // base units
  combinedPrice: number; // product of entry prices
  potentialPayout: number; // stake / combinedPrice (capped)
  status: ParlayStatus;
  createdAt: number;
  settledAt?: number;
  claimTx?: string;
}

/** Anonymized live call tape entry (sentiment as product). */
export interface SentimentEvent {
  id: string;
  fixtureId: string;
  marketId: string;
  kind: "micro" | "meso" | "parlay" | "macro";
  outcome: string;
  label: string;
  amount: number; // whole mUSDC
  walletShort: string;
  ts: number;
}

export interface MatchPass {
  fixtureId: string;
  wallet: string;
  /** Free Moment chips remaining (whole mUSDC). */
  chipsLeft: number;
  purchasedAt: number;
}

export interface Squad {
  squadId: string;
  name: string;
  captain: string;
  members: string[];
  vaultBalance: number; // base units pooled
  /** Curated marketIds the vault is allocated across (equal weight). */
  basket: string[];
  createdAt: number;
}

export interface KeeperTip {
  tipId: string;
  fromWallet: string;
  toWallet: string;
  marketId: string;
  amount: number; // base units
  createdAt: number;
  tx: string;
}

export type ClaimStatus = "open" | "won" | "lost" | "claimed";

/**
 * A wallet's holding of one outcome in one market. Shares redeem at 1 unit of
 * collateral (100¢) if the outcome wins, 0 otherwise.
 */
export interface Position {
  positionId: string;
  marketId: string;
  fixtureId: string;
  wallet: string;
  outcome: string;
  shares: number; // outcome shares held (fractional allowed)
  costBasis: number; // net collateral paid, base units (6 decimals)
  createdAt: number;
  updatedAt: number;
  claimStatus: ClaimStatus;
  payout?: number; // redemption in base units, set at settlement for winners
  claimTx?: string;
}

/** Mock-USDC balance ledger entry for a wallet (base units, 6 decimals). */
export interface WalletAccount {
  wallet: string;
  balance: number;
  createdAt: number;
}

export interface MerkleNode {
  hash: string; // hex
  isRightSibling: boolean;
}

export interface StatToProve {
  key: number;
  value: number;
  period: number;
}

/**
 * Mirrors TxLINE's /api/scores/stat-validation `ScoresStatValidation` payload:
 * a three-stage proof linking an individual stat → fixture event subtree → main
 * daily batch root (the root that is anchored on-chain in the Txoracle program).
 */
export interface ScoresStatValidation {
  ts: number;
  statToProve: StatToProve;
  eventStatRoot: string;
  summary: {
    fixtureId: number;
    updateStats: {
      updateCount: number;
      minTimestamp: number;
      maxTimestamp: number;
    };
    eventStatsSubTreeRoot: string;
  };
  statProof: MerkleNode[];
  subTreeProof: MerkleNode[];
  mainTreeProof: MerkleNode[];
  statToProve2?: StatToProve;
  statProof2?: MerkleNode[];
}

/**
 * Explicit verification state — never implies on-chain CPI success without a
 * real explorer transaction. Legacy aliases map in dto/UI for old receipts.
 */
export type VerificationState =
  | "unverified"
  | "replay_merkle_ok" // offline replay merkle folded locally
  | "live_proof_fetched" // live TxLINE proof received; no CPI (or CPI soft-failed)
  | "onchain_cpi_ok" // real settle + validateStat CPI succeeded
  | "failed"
  | "proof_unavailable";

/** @deprecated Prefer VerificationState. Kept for DTO/UI aliases. */
export type ValidationStatus =
  | VerificationState
  | "verified_offchain" // → replay_merkle_ok | live_proof_fetched
  | "verified_onchain"; // → onchain_cpi_ok only when settlementTx is real

export interface SettlementReceipt {
  receiptId: string;
  marketId: string;
  fixtureId: string;
  competition: string;
  matchName: string;
  ruleText: string;
  predicate: Predicate;
  finalStats: Record<string, number>; // human label -> value
  // Proof material
  txlineProofRef: string; // endpoint/source string
  proofSource: "replay" | "live" | "historical";
  validation: ScoresStatValidation;
  merkleRoot: string; // hex of the main/daily root
  /** True only when mainRoot is a real Txoracle daily root (live/historical). */
  rootAnchored: boolean;
  verificationState: VerificationState;
  /** @deprecated Alias of verificationState for older UI paths. */
  validationStatus: ValidationStatus;
  validationTx?: string; // Solana tx of validateStat (only when CPI ran)
  settlementTx?: string; // Solana tx of settle_market (only when CPI ran)
  explorerUrl?: string; // set only when settlementTx is a real signature
  winningOutcome: string;
  payoutSummary: {
    totalPool: number;
    winningPool: number;
    losingPool: number;
    winners: number;
  };
  createdAt: number;
  appVersion: string;
}

/** Condensed historical TxLINE cassette for Judge Mode. */
export interface DemoCassette {
  schemaVersion: number;
  fixtureId: string;
  homeTeam: string;
  awayTeam: string;
  competition: string;
  competitionId: number;
  kickoffTime: number;
  finalScore: { home: number; away: number };
  events: MatchEvent[];
  referenceOdds?: {
    matchResult?: { home: number; draw: number; away: number };
    over25?: { over: number; under: number };
    participant1IsHome?: boolean;
    pricingSource?: PricingSource;
    note?: string;
  };
  proofRefs?: Record<string, ScoresStatValidation>;
  provenance: {
    endpoints: string[];
    capturedAt: string;
    seqRange: { min: number; max: number };
    rawStreamSha256: string;
  };
}

export interface ReplayState {
  fixtureId: string | null;
  playing: boolean;
  speed: number; // ticks-per-real-second multiplier
  clock: number; // simulated match minute
  cursor: number; // index into the event timeline
  totalEvents: number;
  finished: boolean;
}
