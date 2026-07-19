// Replay TxlineSource — generates genuine, internally-consistent three-stage
// Merkle proofs from the app's authoritative final state. The proof verifies
// in-app; its root is app-generated (NOT anchored on-chain) and the receipt
// labels it as such.

import { generateProof } from "../merkle";
import { BASE_KEY, PERIOD, readStat, statKey } from "../stats";
import type { StatToProve } from "../types";
import { SEED_FIXTURES } from "../seed/fixtures";
import { sha256Hex } from "../merkle";
import type {
  NormalizedFixture,
  ProofResult,
  StatValidationArgs,
  TxlineSource,
  TxlineStatusInfo,
} from "./source";

// The canonical 8 full-match base stats, in fixed order. The proof's event tree
// is built over exactly these leaves so statKey -> leaf index is deterministic.
const FULL_MATCH_KEYS = [
  statKey(BASE_KEY.P1_GOALS, PERIOD.FULL_MATCH),
  statKey(BASE_KEY.P2_GOALS, PERIOD.FULL_MATCH),
  statKey(BASE_KEY.P1_YELLOW, PERIOD.FULL_MATCH),
  statKey(BASE_KEY.P2_YELLOW, PERIOD.FULL_MATCH),
  statKey(BASE_KEY.P1_RED, PERIOD.FULL_MATCH),
  statKey(BASE_KEY.P2_RED, PERIOD.FULL_MATCH),
  statKey(BASE_KEY.P1_CORNERS, PERIOD.FULL_MATCH),
  statKey(BASE_KEY.P2_CORNERS, PERIOD.FULL_MATCH),
];

export class ReplayTxlineSource implements TxlineSource {
  readonly mode = "replay" as const;
  constructor(private bootTime: number) {}

  async listFixtures(): Promise<NormalizedFixture[]> {
    return SEED_FIXTURES.map((f) => ({
      fixtureId: f.fixtureId,
      competitionId: f.competitionId,
      competition: f.competition,
      homeTeamId: f.homeTeamId,
      homeTeam: f.homeTeam,
      awayTeamId: f.awayTeamId,
      awayTeam: f.awayTeam,
      kickoffTime: this.bootTime + f.kickoffOffsetMin * 60,
      participant1IsHome: true,
    }));
  }

  async getScores(): Promise<null> {
    // Replay mode drives match state through the store's replay engine, not the
    // TxlineSource. Returning null tells the store to keep its applied state.
    return null;
  }

  async getStatValidation(args: StatValidationArgs): Promise<ProofResult> {
    const { fixtureId, seq, statKey: key, statKey2, finalStats } = args;

    // Build the 8 full-match stat leaves from authoritative final state.
    const eventStats: StatToProve[] = FULL_MATCH_KEYS.map((k) => ({
      key: k,
      value: readStat(finalStats, k),
      period: PERIOD.FULL_MATCH,
    }));

    const statIndex = FULL_MATCH_KEYS.indexOf(key);
    if (statIndex < 0) throw new Error(`Replay proof: unsupported statKey ${key}`);
    const statIndex2 = statKey2 !== undefined ? FULL_MATCH_KEYS.indexOf(statKey2) : undefined;
    if (statKey2 !== undefined && statIndex2! < 0) {
      throw new Error(`Replay proof: unsupported statKey2 ${statKey2}`);
    }

    // Deterministic synthetic siblings so the same fixture always yields the
    // same root (stable receipts across restarts).
    const fid = Number(fixtureId);
    const siblingEventRoots = [0, 1, 2].map((i) => sha256Hex(`evt|${fixtureId}|${i}`));
    const siblingSummaryLeaves = [0, 1, 2, 3, 4].map((i) => sha256Hex(`fix|${fixtureId}|${i}`));
    const ts = Math.floor(this.bootTime);

    const { validation, mainRoot } = generateProof({
      fixtureId: fid,
      ts,
      eventStats,
      statIndex,
      statIndex2: statIndex2 === -1 ? undefined : statIndex2,
      siblingEventRoots,
      siblingSummaryLeaves,
      updateCount: seq,
      minTimestamp: ts - 90 * 60,
      maxTimestamp: ts,
    });

    return {
      validation,
      mainRoot,
      anchored: false,
      source: "replay",
      endpoint: `replay://scores/stat-validation?fixtureId=${fixtureId}&seq=${seq}&statKey=${key}${
        statKey2 !== undefined ? `&statKey2=${statKey2}` : ""
      }`,
    };
  }

  status(): TxlineStatusInfo {
    return {
      mode: "replay",
      configured: true,
      detail:
        "Replay mode: markets are driven by captured TxLINE-shaped match logs. " +
        "Proofs are real three-stage Merkle proofs generated from observed final " +
        "state; the batch root is app-generated and not anchored on-chain.",
    };
  }
}
