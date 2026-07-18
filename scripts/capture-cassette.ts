#!/usr/bin/env npx tsx
/* eslint-disable no-console */
/**
 * Capture a condensed TxLINE historical cassette for Judge Mode.
 * Usage: npm run capture:cassette -- [fixtureId]
 * Never writes credentials. Requires TXLINE_API_TOKEN (+ optional JWT) in env.
 */
import { createHash } from "node:crypto";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { SseParser } from "../lib/txline/liveClient";
import { normalizeLiveFrame } from "../lib/liveEngine";
import type { DemoCassette, MatchEvent } from "../lib/types";

const FIXTURE_ID = process.argv[2] || "18192996";
const FIXTURES: Record<string, { home: string; away: string; slug: string; final: [number, number] }> = {
  "18192996": { home: "Mexico", away: "England", slug: "mexico-england", final: [2, 3] },
  "18202701": { home: "Argentina", away: "Egypt", slug: "argentina-egypt", final: [3, 2] },
  "18193785": { home: "USA", away: "Belgium", slug: "usa-belgium", final: [1, 4] },
  "18222446": { home: "Argentina", away: "Switzerland", slug: "argentina-switzerland", final: [3, 1] },
};
const FIXTURE = FIXTURES[FIXTURE_ID] ?? {
  home: "Home",
  away: "Away",
  slug: `fixture-${FIXTURE_ID}`,
  final: [0, 0] as [number, number],
};
const BASE = process.env.TXLINE_BASE_URL || "https://txline.txodds.com";
const TOKEN = process.env.TXLINE_API_TOKEN || "";

async function guestJwt(): Promise<string> {
  if (process.env.TXLINE_GUEST_JWT) return process.env.TXLINE_GUEST_JWT;
  const res = await fetch(`${BASE}/auth/guest/start`, { method: "POST" });
  if (!res.ok) throw new Error(`guest auth failed: ${res.status}`);
  const j = (await res.json()) as { token?: string };
  if (!j.token) throw new Error("no guest token");
  return j.token;
}

async function main() {
  if (!TOKEN) {
    console.error("TXLINE_API_TOKEN required");
    process.exit(1);
  }
  const jwt = await guestJwt();
  const headers = {
    Authorization: `Bearer ${jwt}`,
    "X-Api-Token": TOKEN,
    Accept: "text/event-stream",
  };
  const endpoint = `${BASE}/api/scores/historical/${FIXTURE_ID}`;
  console.log("Fetching", endpoint);
  const res = await fetch(endpoint, { headers, cache: "no-store" });
  if (!res.ok || !res.body) throw new Error(`historical failed: ${res.status}`);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const parser = new SseParser();
  const rawChunks: string[] = [];
  const bySeq = new Map<number, MatchEvent>();
  let p1Home = true;
  let homeTeam = FIXTURE.home;
  let awayTeam = FIXTURE.away;

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = decoder.decode(value, { stream: true });
    rawChunks.push(chunk);
    for (const ev of parser.push(chunk)) {
      if (ev.event === "heartbeat" || !ev.data) continue;
      try {
        const raw = JSON.parse(ev.data);
        if (typeof raw.Participant1IsHome === "boolean") p1Home = raw.Participant1IsHome;
        if (raw.HomeTeamName) homeTeam = String(raw.HomeTeamName);
        if (raw.AwayTeamName) awayTeam = String(raw.AwayTeamName);
        const norm = normalizeLiveFrame(FIXTURE_ID, raw, p1Home);
        bySeq.set(norm.seq, norm);
      } catch {
        /* skip */
      }
    }
  }

  const events = [...bySeq.values()].sort((a, b) => a.seq - b.seq);
  // Condense: keep goals/cards/VAR/penalties/corners + finalisation + every Nth tick.
  const KEY = new Set([
    "goal",
    "penalty",
    "var",
    "var_goal",
    "red_card",
    "yellow_card",
    "corner",
    "game_finalised",
    "halftime_finalised",
  ]);
  const condensed: MatchEvent[] = [];
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    const keep =
      KEY.has(e.action) ||
      e.statusId === 5 ||
      e.statusId === 100 ||
      i === 0 ||
      i === events.length - 1 ||
      i % 25 === 0;
    if (keep) condensed.push(e);
  }

  const rawStream = rawChunks.join("");
  const hash = createHash("sha256").update(rawStream).digest("hex");
  const last = condensed[condensed.length - 1];
  const cassette: DemoCassette = {
    schemaVersion: 1,
    fixtureId: FIXTURE_ID,
    homeTeam: homeTeam === "Home" ? FIXTURE.home : homeTeam,
    awayTeam: awayTeam === "Away" ? FIXTURE.away : awayTeam,
    competition: "World Cup",
    competitionId: 72,
    kickoffTime: Math.floor((condensed[0]?.tsMs || Date.now()) / 1000) - 3600,
    finalScore: {
      home: last?.stats[1] ?? FIXTURE.final[0],
      away: last?.stats[2] ?? FIXTURE.final[1],
    },
    events: condensed,
    provenance: {
      endpoints: [endpoint],
      capturedAt: new Date().toISOString(),
      seqRange: {
        min: condensed[0]?.seq ?? 0,
        max: condensed[condensed.length - 1]?.seq ?? 0,
      },
      rawStreamSha256: hash,
    },
  };

  // Optional odds snapshot
  try {
    const oddsUrl = `${BASE}/api/odds/snapshot/${FIXTURE_ID}`;
    const oRes = await fetch(oddsUrl, {
      headers: { Authorization: `Bearer ${jwt}`, "X-Api-Token": TOKEN },
    });
    if (oRes.ok) {
      cassette.provenance.endpoints.push(oddsUrl);
      const odds = (await oRes.json()) as any;
      // Best-effort StablePrice extraction — shape varies by fixture coverage.
      console.log("Odds snapshot status", oRes.status, Array.isArray(odds) ? odds.length : typeof odds);
    }
  } catch {
    /* optional */
  }

  const outDir = join(process.cwd(), "lib/seed/cassettes");
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, `${FIXTURE.slug}-${FIXTURE_ID}.json`);
  writeFileSync(outPath, JSON.stringify(cassette, null, 2));
  console.log(`Wrote ${outPath}`);
  console.log(`events raw=${events.length} condensed=${condensed.length} sha256=${hash.slice(0, 16)}…`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
