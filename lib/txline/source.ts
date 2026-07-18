// ─────────────────────────────────────────────────────────────────────────────
// TxlineSource — the single seam between the app and TxLINE.
//
// Everything that touches TxLINE data goes through this interface. Two
// implementations:
//   • ReplayTxlineSource (default) — demo-safe, generates verifiable proofs from
//     captured TxLINE-shaped match logs.
//   • LiveTxlineSource — hits the real TxLINE REST/SSE endpoints with a JWT +
//     X-Api-Token, returning real on-chain-anchored proofs.
//
// Swapping is a one-line env change (TXLINE_SOURCE), so the entire settlement
// path is identical regardless of where the data came from.
// ─────────────────────────────────────────────────────────────────────────────

import type { ScoresStatValidation } from "../types";
import type { StatSource } from "../stats";

export interface NormalizedFixture {
  fixtureId: string;
  competitionId: number;
  competition: string;
  homeTeamId: number;
  homeTeam: string;
  awayTeamId: number;
  awayTeam: string;
  kickoffTime: number; // unix seconds
  /** Canonical fixture-level mapping reused when score frames omit the flag. */
  participant1IsHome: boolean;
}

export interface ProofResult {
  validation: ScoresStatValidation;
  /** The daily batch root the proof chains to. */
  mainRoot: string;
  /** True when `mainRoot` is a real Txoracle on-chain root (live mode). */
  anchored: boolean;
  source: "replay" | "live" | "historical";
  /** The endpoint/source string recorded on the receipt. */
  endpoint: string;
}

export interface StatValidationArgs {
  fixtureId: string;
  seq: number;
  statKey: number;
  statKey2?: number;
  /** Authoritative final stats observed by the app (used by replay proofs). */
  finalStats: StatSource;
}

export interface TxlineStatusInfo {
  mode: "replay" | "live";
  baseUrl?: string;
  configured: boolean;
  detail: string;
}

/** Normalized live match state derived from the TxLINE scores feed. */
export interface ScoreState {
  score: { home: number; away: number };
  corners: { home: number; away: number };
  yellowCards: { home: number; away: number };
  redCards: { home: number; away: number };
  minute: number;
  lastSeq: number;
  /** True when in-play score events exist (match has kicked off). */
  started: boolean;
  /** True when a full-time StatusId / game_finalised / period 100 was observed. */
  statusFinal: boolean;
  /** Timestamp (ms) of the most recent score event, 0 if unknown. */
  lastEventTs: number;
  /** True when the latest event reports a running match clock. */
  clockRunning: boolean;
  finalPeriod?: number;
  finalitySource?: "status_5" | "game_finalised" | "period_100";
}

/** Handle returned by streamEvents; call to close the stream permanently. */
export type StreamStop = () => void;

export interface StreamHandlers {
  /** Called once per SSE data message with the raw Scores record. */
  onFrame: (raw: any) => void;
  /** Connection lifecycle notifications ("connected" | "reconnecting" | "stopped"). */
  onStatus?: (status: string) => void;
}

export interface OddsSnapshot {
  fixtureId: string;
  participant1IsHome: boolean;
  matchResult?: { home: number; draw: number; away: number };
  over25?: { over: number; under: number };
  source: "stableprice" | "model_prior" | "neutral";
  raw: unknown[];
}

export interface TxlineSource {
  readonly mode: "replay" | "live";
  listFixtures(): Promise<NormalizedFixture[]>;
  /** Current normalized scores for a fixture, or null if none available. */
  getScores(fixtureId: string): Promise<ScoreState | null>;
  getStatValidation(args: StatValidationArgs): Promise<ProofResult>;
  /** Open the real-time scores SSE stream (all fixtures). Live source only. */
  streamEvents?(handlers: StreamHandlers): StreamStop;
  /** Optional StablePrice / odds snapshot for LMSR seeding. */
  getOddsSnapshot?(fixtureId: string): Promise<OddsSnapshot | null>;
  /** Optional historical score events (cassette / historical endpoint). */
  getHistoricalScores?(fixtureId: string): Promise<import("../types").MatchEvent[]>;
  status(): TxlineStatusInfo;
}
