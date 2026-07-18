import { NextResponse } from "next/server";
import { getRuntimeRegistry } from "@/lib/runtime";
import { sourceStatusDTO } from "@/lib/api";
import { getExchangeRepository } from "@/lib/exchangeRepository";
import { getNewsMonitor } from "@/lib/newsSignals";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const store = getRuntimeRegistry().live;
  await store.ensureLive().catch(() => undefined);
  const database = await getExchangeRepository().health();
  const source = sourceStatusDTO(store);
  return NextResponse.json({
    ready: store.listFixtures().some((fixture) => fixture.fixtureId !== "tournament"),
    source,
    database,
    news: getNewsMonitor().health(),
    ingestion: {
      lastUpstreamEventAt: store.upstreamLastEventAt || null,
      lagMs: store.upstreamLastEventAt ? Math.max(0, Date.now() - store.upstreamLastEventAt) : null,
      streamConnected: store.streamConnected,
    },
    browserSse: { clients: store.browserSseClients },
    version: store.version,
  });
}
