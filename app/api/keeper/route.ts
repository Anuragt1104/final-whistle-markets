import { NextResponse } from "next/server";
import { getStore } from "@/lib/store";
import { keeperItemDTO, sourceStatusDTO } from "@/lib/api";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const store = getStore();
  return NextResponse.json({
    queue: store.keeperQueue().map((m) => keeperItemDTO(store, m)),
    source: sourceStatusDTO(store),
    version: store.version,
  });
}
