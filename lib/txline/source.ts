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
}

export interface ProofResult {
  validation: ScoresStatValidation;
  /** The daily batch root the proof chains to. */
  mainRoot: string;
  /** True when `mainRoot` is a real Txoracle on-chain root (live mode). */
  anchored: boolean;
  source: "replay" | "live";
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

export interface TxlineSource {
  readonly mode: "replay" | "live";
  listFixtures(): Promise<NormalizedFixture[]>;
  getStatValidation(args: StatValidationArgs): Promise<ProofResult>;
  status(): TxlineStatusInfo;
}
