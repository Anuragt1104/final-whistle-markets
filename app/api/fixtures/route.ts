import { NextResponse } from "next/server";
import { getStore } from "@/lib/store";
import { fixtureDTO, sourceStatusDTO } from "@/lib/api";
import { getExchangeRepository } from "@/lib/exchangeRepository";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const store = getStore();
  await store.ensureLive(); // serverless-safe live bootstrap
  await getExchangeRepository().hydrate(store, "live").catch(() => undefined);
  return NextResponse.json({
    fixtures: store
      .listFixtures()
      .filter((f) => f.fixtureId !== "tournament")
      .map((f) => fixtureDTO(store, f)),
    replay: store.replayState(),
    source: sourceStatusDTO(store),
    version: store.version,
  });
}
