import { NextResponse } from "next/server";
import { getStore } from "@/lib/store";
import { fixtureDTO, marketDTO } from "@/lib/api";
import { getSeedFixture } from "@/lib/seed/fixtures";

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
  const timeline = (seed?.timeline ?? [])
    .filter((e) => e.seq <= fixture.lastSeq)
    .map((e) => ({
      seq: e.seq,
      minute: e.minute,
      label: e.label,
      gameState: e.gameState,
      score: e.score,
    }))
    .reverse();

  return NextResponse.json({
    fixture: fixtureDTO(store, fixture),
    markets: store.marketsForFixture(fixture.fixtureId).map((m) => marketDTO(store, m)),
    priceJumps: store.priceJumpsFor(fixture.fixtureId),
    timeline,
    hasReplay: !!seed,
    replay: store.replayState(),
    version: store.version,
  });
}
