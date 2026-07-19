import { getDemoCassette } from "./seed/cassettes";

export type ReplayCheckpointId =
  | "kickoff"
  | "england_goal"
  | "var_review"
  | "red_card"
  | "penalty"
  | "game_finalised";

export interface ReplayCheckpoint {
  id: ReplayCheckpointId;
  label: string;
  seq: number;
  cursor: number;
  minute: number | null;
  action: string;
}

export interface AdvanceToCheckpointResult {
  checkpoint: ReplayCheckpoint;
  fromCursor: number;
  toCursor: number;
  fromSeq: number | null;
  toSeq: number;
  appliedEvents: number;
  finished: boolean;
}

const MEXICO_ENGLAND_CHECKPOINTS: ReadonlyArray<{
  id: ReplayCheckpointId;
  label: string;
  seq: number;
  action: string;
}> = [
  { id: "kickoff", label: "Kickoff", seq: 0, action: "kickoff" },
  { id: "england_goal", label: "England goal", seq: 338, action: "goal" },
  { id: "var_review", label: "VAR review", seq: 380, action: "var" },
  { id: "red_card", label: "Red card", seq: 568, action: "red_card" },
  { id: "penalty", label: "Penalty", seq: 602, action: "penalty" },
  { id: "game_finalised", label: "Final whistle", seq: 1046, action: "game_finalised" },
];

/**
 * Recording checkpoints are derived against the cassette itself. The cursor is
 * the first position after the target event, so advancing to it preserves every
 * preceding event and never injects a synthetic match state.
 */
export function listReplayCheckpoints(fixtureId: string): ReplayCheckpoint[] {
  if (fixtureId !== "18192996") return [];
  const cassette = getDemoCassette(fixtureId);
  if (!cassette) return [];

  return MEXICO_ENGLAND_CHECKPOINTS.map((definition) => {
    if (definition.seq === 0) {
      return { ...definition, cursor: 0, minute: 0 };
    }
    const index = cassette.events.findIndex((event) => event.seq === definition.seq);
    if (index < 0) throw new Error(`Replay checkpoint ${definition.id} is missing sequence ${definition.seq}`);
    const event = cassette.events[index];
    return {
      ...definition,
      cursor: index + 1,
      minute: event.action === "game_finalised" ? null : Math.floor(event.clockSec / 60),
    };
  });
}

export function replayCheckpoint(fixtureId: string, checkpointId: string): ReplayCheckpoint | undefined {
  return listReplayCheckpoints(fixtureId).find((checkpoint) => checkpoint.id === checkpointId);
}
