import { getEventHub, type ExchangeEvent } from "@/lib/liveEvents";
import { fixtureDTO, marketDTO, sourceStatusDTO } from "@/lib/api";
import { REPLAY_SESSION_COOKIE, getRuntimeRegistry, readCookie } from "@/lib/runtime";
import type { Store } from "@/lib/store";
import { getNewsMonitor } from "@/lib/newsSignals";
import { projectCapturedTimeline } from "@/lib/timelineProjection";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

function wireEvent(store: Store, event: ExchangeEvent) {
  const patch: Record<string, unknown> = {};
  if (event.fixtureId) {
    const fixture = store.getFixture(event.fixtureId);
    if (fixture) {
      const full = fixtureDTO(store, fixture);
      const { markets: _markets, ...fixtureState } = full;
      patch.fixture = fixtureState;
      patch.curator = store.curatorDecisionFor(event.fixtureId) ?? null;
      patch.news = getNewsMonitor().signalsForFixture(fixture).slice(0, 5);
      const timelineEvent = projectCapturedTimeline(store.recentEventsFor(event.fixtureId), {
        homeTeam: fixture.homeTeam,
        awayTeam: fixture.awayTeam,
        participant1IsHome: true,
      })[0];
      if (timelineEvent) patch.timelineEvent = timelineEvent;
      // Replay controls can apply many score frames in one server turn. React
      // may batch those SSE messages, so the terminal replay envelope carries
      // the resulting market snapshot as the authoritative checkpoint result.
      if (event.topic === "graph" || event.topic === "replay") {
        patch.markets = store.marketsForFixture(event.fixtureId).map((market) => marketDTO(store, market));
      }
    }
  }
  if (event.marketId) {
    const market = store.getMarket(event.marketId);
    if (market) patch.market = marketDTO(store, market);
  }
  if (event.topic === "replay") patch.replay = store.judgeDemoState();
  if (event.topic === "source") patch.source = sourceStatusDTO(store);
  return { ...event, patch };
}

export async function GET(req: Request) {
  const registry = getRuntimeRegistry();
  const replay = registry.getReplay(readCookie(req, REPLAY_SESSION_COOKIE));
  // A private replay is already a complete, credential-free runtime. Waiting
  // for the upstream live bootstrap here delayed its SSE subscription long
  // enough to miss fast judge-control actions immediately after navigation.
  if (!replay) await registry.live.ensureLive();
  const runtimeId = replay?.runtimeId ?? "live";
  const store = replay?.store ?? registry.live;
  const hub = getEventHub();
  const encoder = new TextEncoder();
  const lastEventId = Number(req.headers.get("last-event-id") ?? 0);
  let cleanup: (() => void) | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send = (eventName: string, data: unknown, id?: number) => {
        if (closed) return;
        try {
          const prefix = id ? `id: ${id}\n` : "";
          controller.enqueue(encoder.encode(`${prefix}event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch { closed = true; }
      };
      store.trackBrowserSse(1);
      send("snapshot", {
        runtimeId,
        revision: hub.latestRevision(runtimeId),
        replay: replay?.state() ?? null,
        source: sourceStatusDTO(store),
      });
      const unsubscribe = hub.subscribe(runtimeId, (event) => send("exchange", wireEvent(store, event), event.eventId));
      if (lastEventId > 0) {
        for (const event of hub.since(runtimeId, lastEventId)) send("exchange", wireEvent(store, event), event.eventId);
      }
      const heartbeat = setInterval(() => send("heartbeat", { ts: Date.now(), runtimeId }), 15_000);
      cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        unsubscribe();
        store.trackBrowserSse(-1);
      };
    },
    cancel() { cleanup?.(); },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
