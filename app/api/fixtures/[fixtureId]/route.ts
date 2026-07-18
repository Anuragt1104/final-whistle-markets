import { NextResponse } from "next/server";
import { getStore } from "@/lib/store";
import { fixtureDTO, marketDTO } from "@/lib/api";
import { getSeedFixture } from "@/lib/seed/fixtures";
import { getDemoCassette } from "@/lib/seed/cassettes";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  _req: Request,
  { params }: { params: { fixtureId: string } },
) {
  const store = getStore();
  await store.ensureLive();
  const fixture = store.getFixture(params.fixtureId);
  if (!fixture) return NextResponse.json({ error: "Fixture not found" }, { status: 404 });

  // Reveal only the timeline events that have already occurred (no spoilers).
  const seed = getSeedFixture(fixture.fixtureId);
  const cassette = getDemoCassette(fixture.fixtureId);
  const capturedTimeline = (cassette?.events ?? [])
    .filter((event) => event.seq <= fixture.lastSeq)
    .filter((event) => event.action !== "update" || event.seq % 50 === 0)
    .map((event) => ({
      seq: event.seq,
      minute: Math.round(event.clockSec / 60),
      label: event.action.replaceAll("_", " ").toUpperCase(),
      action: event.action,
      participant: event.participant,
      gameState: event.gameState,
      score: { home: event.stats[1] ?? 0, away: event.stats[2] ?? 0 },
    }));
  const timeline = (capturedTimeline.length ? capturedTimeline : (seed?.timeline ?? [])
    .filter((e) => e.seq <= fixture.lastSeq)
    .map((e) => ({
      seq: e.seq,
      minute: e.minute,
      label: e.label,
      gameState: e.gameState,
      score: e.score,
    })))
    .reverse();

  return NextResponse.json({
    fixture: fixtureDTO(store, fixture),
    markets: store.marketsForFixture(fixture.fixtureId).map((m) => marketDTO(store, m)),
    priceJumps: store.priceJumpsFor(fixture.fixtureId),
    timeline,
    hasReplay: !!seed || !!cassette,
    replay: cassette ? store.judgeDemoState() : store.replayState(),
    version: store.version,
  });
}
