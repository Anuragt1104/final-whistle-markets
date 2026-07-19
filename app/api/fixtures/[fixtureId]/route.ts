import { NextResponse } from "next/server";
import { getRuntimeRegistry } from "@/lib/runtime";
import { fixtureDTO, marketDTO } from "@/lib/api";
import { getSeedFixture } from "@/lib/seed/fixtures";
import { getDemoCassette } from "@/lib/seed/cassettes";
import { getExchangeRepository } from "@/lib/exchangeRepository";
import { getNewsMonitor } from "@/lib/newsSignals";
import { projectCapturedTimeline } from "@/lib/timelineProjection";
import { listReplayCheckpoints } from "@/lib/replayCheckpoints";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ fixtureId: string }> },
) {
  const { fixtureId } = await params;
  const sessionId = req.headers.get("cookie")?.match(/(?:^|;\s*)fwm_replay_session=([^;]+)/)?.[1];
  const store = getRuntimeRegistry().resolve(sessionId, fixtureId);
  await store.ensureLive();
  const replay = getRuntimeRegistry().getReplay(sessionId);
  await getExchangeRepository().hydrate(store, replay?.store === store ? replay.runtimeId : "live").catch(() => undefined);
  const fixture = store.getFixture(fixtureId);
  if (!fixture) return NextResponse.json({ error: "Fixture not found" }, { status: 404 });

  // Reveal only the timeline events that have already occurred (no spoilers).
  const seed = getSeedFixture(fixture.fixtureId);
  const cassette = getDemoCassette(fixture.fixtureId);
  const capturedTimeline = cassette
    ? projectCapturedTimeline(
      cassette.events.filter((event) => event.seq <= fixture.lastSeq),
      {
        homeTeam: cassette.homeTeam,
        awayTeam: cassette.awayTeam,
        participant1IsHome: cassette.referenceOdds?.participant1IsHome ?? true,
      },
    )
    : [];
  const timeline = capturedTimeline.length
    ? capturedTimeline
    : (seed?.timeline ?? [])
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
    curator: store.curatorDecisionFor(fixture.fixtureId) ?? null,
    news: getNewsMonitor().signalsForFixture(fixture).slice(0, 5),
    timeline,
    hasReplay: !!seed || !!cassette,
    replay: cassette && store.source.mode === "replay" ? store.judgeDemoState() : store.replayState(),
    replayMeta: cassette ? {
      capturedAt: cassette.provenance.capturedAt,
      hash: cassette.provenance.rawStreamSha256,
      checkpoints: listReplayCheckpoints(cassette.fixtureId),
      stablePriceAvailable: cassette.referenceOdds?.matchResult !== undefined
        && cassette.referenceOdds.pricingSource === "stableprice",
    } : null,
    version: store.version,
  });
}
