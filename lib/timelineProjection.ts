import type { MatchEvent } from "./types";

export interface TimelineProjectionOptions {
  homeTeam: string;
  awayTeam: string;
  participant1IsHome: boolean;
}

export interface ProjectedTimelineEvent {
  seq: number;
  minute: number | null;
  label: string;
  action: string;
  participant: 0 | 1 | 2;
  score: { home: number; away: number };
}

const TECHNICAL_ACTIONS = new Set(["status", "clock_adjustment", "disconnected", "update"]);

function mappedParticipant(participant: 0 | 1 | 2, participant1IsHome: boolean): 0 | 1 | 2 {
  if (participant === 0 || participant1IsHome) return participant;
  return participant === 1 ? 2 : 1;
}

function scoreFor(event: MatchEvent, participant1IsHome: boolean) {
  const participant1 = event.stats[1] ?? 0;
  const participant2 = event.stats[2] ?? 0;
  return participant1IsHome
    ? { home: participant1, away: participant2 }
    : { home: participant2, away: participant1 };
}

function signalFor(event: MatchEvent, action = event.action) {
  const keys = action === "goal" ? [1, 2]
    : action === "yellow_card" ? [3, 4]
      : action === "red_card" ? [5, 6]
        : action === "corner" ? [7, 8]
          : [];
  return keys.map((key) => event.stats[key] ?? 0).join(":");
}

function eventLabel(action: string, participant: 0 | 1 | 2, options: TimelineProjectionOptions) {
  if (action === "game_finalised") return "FULL TIME / PROOF READY";
  if (action === "halftime_finalised") return "HALF TIME";
  if (action === "var" || action === "var_goal") return "VAR REVIEW";
  const team = participant === 1 ? options.homeTeam : participant === 2 ? options.awayTeam : "MATCH";
  const labels: Record<string, string> = {
    goal: "GOAL",
    yellow_card: "YELLOW CARD",
    red_card: "RED CARD",
    penalty: "PENALTY",
    corner: "CORNER",
    shot: "SHOT",
  };
  const label = labels[action] ?? action.replaceAll("_", " ").toUpperCase();
  return participant === 0 ? label : `${team} ${label}`;
}

/** Convert raw captured frames into the stable, human event rail used by the match screen. */
export function projectCapturedTimeline(
  events: MatchEvent[],
  options: TimelineProjectionOptions,
): ProjectedTimelineEvent[] {
  const visible = events.filter((event) => !TECHNICAL_ACTIONS.has(event.action));
  const groups: MatchEvent[][] = [];
  for (const event of visible) {
    const prior = groups.at(-1);
    if (prior && prior[0].action === event.action && prior[0].clockSec === event.clockSec && prior[0].participant === event.participant) {
      prior.push(event);
    } else {
      groups.push([event]);
    }
  }

  const projected = groups.map((group) => {
    const groupStart = events.findIndex((event) => event.seq === group[0].seq);
    let baselineSignal = "";
    for (let index = groupStart - 1; index >= 0; index--) {
      baselineSignal = signalFor(events[index], group[0].action);
      if (baselineSignal) break;
    }
    const signals = group.map((event) => signalFor(event));
    const changedIndex = signals.findIndex((signal) => signal !== "" && signal !== baselineSignal);
    const selected = changedIndex >= 0 ? group[changedIndex] : group.at(-1)!;
    const participant = mappedParticipant(selected.participant, options.participant1IsHome);
    return {
      seq: selected.seq,
      minute: selected.action === "game_finalised" ? null : Math.floor(selected.clockSec / 60),
      label: eventLabel(selected.action, participant, options),
      action: selected.action,
      participant,
      score: scoreFor(selected, options.participant1IsHome),
    } satisfies ProjectedTimelineEvent;
  });

  return projected.reverse();
}
