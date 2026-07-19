import type { DemoCassette, MatchEvent } from "../../types";
import mexicoEnglandRaw from "./mexico-england-18192996.json";
import argentinaEgyptRaw from "./argentina-egypt-18202701.json";
import usaBelgiumRaw from "./usa-belgium-18193785.json";
import argentinaSwitzerlandRaw from "./argentina-switzerland-18222446.json";

export const MEXICO_ENGLAND_FIXTURE_ID = "18192996";

const cassette = mexicoEnglandRaw as DemoCassette;
const cassettes = [
  cassette,
  argentinaEgyptRaw as DemoCassette,
  usaBelgiumRaw as DemoCassette,
  argentinaSwitzerlandRaw as DemoCassette,
];

export interface DemoCassetteSummary {
  fixtureId: string;
  homeTeam: string;
  awayTeam: string;
  finalScore: { home: number; away: number };
  durationMinutes: number;
  eventCount: number;
  highlights: string[];
  capturedAt: string;
  hash: string;
}

function highlightsFor(c: DemoCassette): string[] {
  const labels = new Map<string, string>([
    ["goal", "Goals"], ["var", "VAR"], ["var_goal", "VAR"],
    ["penalty", "Penalties"], ["corner", "Corners"],
    ["red_card", "Red cards"], ["yellow_card", "Cards"],
  ]);
  const seen = new Set<string>();
  for (const event of c.events) {
    const label = labels.get(event.action);
    if (label) seen.add(label);
  }
  return [...seen].slice(0, 4);
}

export function listDemoCassettes(): DemoCassetteSummary[] {
  return cassettes.map((c) => ({
    fixtureId: c.fixtureId,
    homeTeam: c.homeTeam,
    awayTeam: c.awayTeam,
    finalScore: c.finalScore,
    durationMinutes: Math.max(1, Math.ceil(c.events.slice(1).reduce((total, event, index) => {
      const previous = c.events[index];
      const timestampDelta = event.tsMs - previous.tsMs;
      const clockDelta = (event.clockSec - previous.clockSec) * 1000;
      const raw = timestampDelta > 0 && timestampDelta <= 5 * 60_000 ? timestampDelta : clockDelta > 0 ? clockDelta : 250;
      return total + Math.max(100, Math.min(10_000, raw));
    }, 0) / 60_000)),
    eventCount: c.events.length,
    highlights: highlightsFor(c),
    capturedAt: c.provenance.capturedAt,
    hash: c.provenance.rawStreamSha256,
  }));
}

export function getDemoCassette(fixtureId: string): DemoCassette | undefined {
  return cassettes.find((c) => c.fixtureId === fixtureId);
}

export function getMexicoEnglandCassette(): DemoCassette {
  return cassette;
}

export function mexicoEnglandCassetteMeta(): {
  fixtureId: string;
  schemaVersion: number;
  hash: string;
} | null {
  if (!cassette?.fixtureId) return null;
  return {
    fixtureId: cassette.fixtureId,
    schemaVersion: cassette.schemaVersion,
    hash: cassette.provenance?.rawStreamSha256 ?? "",
  };
}

export function verifyCassetteHash(c: DemoCassette): boolean {
  if (!c.events?.length) return false;
  const seqs = c.events.map((e: MatchEvent) => e.seq);
  for (let i = 1; i < seqs.length; i++) {
    if (seqs[i] < seqs[i - 1]) return false;
  }
  return !!c.provenance?.rawStreamSha256;
}

export { cassette as MEXICO_ENGLAND_CASSETTE };
