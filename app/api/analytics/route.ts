import { NextResponse } from "next/server";
import { getStore } from "@/lib/store";
import { analyticsDTO, sourceStatusDTO } from "@/lib/api";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Market-viewer analytics: volumes, liquidity, movers, implied-probability
// board across every market — refreshed by the client on each SSE version bump.
export async function GET() {
  const store = getStore();
  await store.ensureLive();
  return NextResponse.json({
    analytics: analyticsDTO(store),
    source: sourceStatusDTO(store),
    version: store.version,
  });
}
