// Historical TxLINE adapter — replays a committed DemoCassette through the
// same ingestEvent path as live/synthetic sources.

import { generateProof, sha256Hex } from "../merkle";
import { BASE_KEY, PERIOD, readStat, statKey } from "../stats";
import type { DemoCassette, StatToProve } from "../types";
import { getMexicoEnglandCassette } from "../seed/cassettes";
import type {
  NormalizedFixture,
  OddsSnapshot,
  ProofResult,
  ScoreState,
  StatValidationArgs,
  TxlineSource,
  TxlineStatusInfo,
} from "./source";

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

export class HistoricalReplaySource implements TxlineSource {
  readonly mode = "replay" as const;
  readonly historical = true;
  private cassette: DemoCassette;

  constructor(cassette?: DemoCassette) {
    this.cassette = cassette ?? getMexicoEnglandCassette();
  }

  async listFixtures(): Promise<NormalizedFixture[]> {
    const c = this.cassette;
    return [
      {
        fixtureId: c.fixtureId,
        competitionId: c.competitionId,
        competition: c.competition,
        homeTeamId: (c as any).homeTeamId ?? 0,
        homeTeam: c.homeTeam,
        awayTeamId: (c as any).awayTeamId ?? 0,
        awayTeam: c.awayTeam,
        kickoffTime: c.kickoffTime,
        participant1IsHome: c.referenceOdds?.participant1IsHome ?? true,
      },
    ];
  }

  async getScores(fixtureId: string): Promise<ScoreState | null> {
    if (fixtureId !== this.cassette.fixtureId) return null;
    const last = this.cassette.events[this.cassette.events.length - 1];
    if (!last) return null;
    const finalEv = this.cassette.events.find((e) => e.action === "game_finalised") ?? last;
    return {
      score: { home: finalEv.stats[1] ?? 0, away: finalEv.stats[2] ?? 0 },
      corners: { home: finalEv.stats[7] ?? 0, away: finalEv.stats[8] ?? 0 },
      yellowCards: { home: finalEv.stats[3] ?? 0, away: finalEv.stats[4] ?? 0 },
      redCards: { home: finalEv.stats[5] ?? 0, away: finalEv.stats[6] ?? 0 },
      minute: Math.round(finalEv.clockSec / 60),
      lastSeq: finalEv.seq,
      started: true,
      statusFinal: true,
      lastEventTs: finalEv.tsMs,
      clockRunning: false,
      finalPeriod: 100,
      finalitySource: "game_finalised",
    };
  }

  async getHistoricalScores(fixtureId: string) {
    if (fixtureId !== this.cassette.fixtureId) return [];
    return this.cassette.events.slice();
  }

  async getOddsSnapshot(fixtureId: string): Promise<OddsSnapshot | null> {
    if (fixtureId !== this.cassette.fixtureId) return null;
    const o = this.cassette.referenceOdds;
    if (!o?.matchResult) return null;
    return {
      fixtureId,
      participant1IsHome: o.participant1IsHome ?? true,
      matchResult: o.matchResult,
      over25: o.over25,
      source: (o as any).pricingSource === "stableprice" ? "stableprice" : "model_prior",
      raw: [],
    };
  }

  async getStatValidation(args: StatValidationArgs): Promise<ProofResult> {
    const captured = this.cassette.proofRefs?.[`${args.statKey}`];
    if (captured) {
      return {
        validation: captured,
        mainRoot: captured.summary.eventStatsSubTreeRoot,
        anchored: false,
        source: "historical",
        endpoint: `cassette:${this.cassette.fixtureId}/proof/${args.statKey}`,
      };
    }
    const eventStats: StatToProve[] = FULL_MATCH_KEYS.map((k) => ({
      key: k,
      value: readStat(args.finalStats, k),
      period: PERIOD.FULL_MATCH,
    }));
    const statIndex = FULL_MATCH_KEYS.indexOf(args.statKey);
    if (statIndex < 0) throw new Error(`Historical proof: unsupported statKey ${args.statKey}`);
    const statIndex2 = args.statKey2 !== undefined ? FULL_MATCH_KEYS.indexOf(args.statKey2) : undefined;
    const fid = Number(args.fixtureId);
    const ts = Math.floor(Date.now() / 1000);
    const { validation, mainRoot } = generateProof({
      fixtureId: fid,
      ts,
      eventStats,
      statIndex,
      statIndex2: statIndex2 === -1 ? undefined : statIndex2,
      siblingEventRoots: [0, 1, 2].map((i) => sha256Hex(`evt|${args.fixtureId}|${i}`)),
      siblingSummaryLeaves: [0, 1, 2, 3, 4].map((i) => sha256Hex(`sum|${args.fixtureId}|${i}`)),
      updateCount: args.seq,
      minTimestamp: ts - 90 * 60,
      maxTimestamp: ts,
    });
    return {
      validation,
      mainRoot,
      anchored: false,
      source: "replay",
      endpoint: `replay://scores/stat-validation?fixtureId=${args.fixtureId}&seq=${args.seq}&statKey=${args.statKey}${
        args.statKey2 !== undefined ? `&statKey2=${args.statKey2}` : ""
      }`,
    };
  }

  status(): TxlineStatusInfo {
    return {
      mode: "replay",
      configured: true,
      detail: `Historical cassette ${this.cassette.fixtureId} (${this.cassette.homeTeam} vs ${this.cassette.awayTeam})`,
    };
  }

  getCassette(): DemoCassette {
    return this.cassette;
  }
}
