import { NextResponse } from "next/server";
import { getStore } from "@/lib/store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Railway / ops health — distinguishes app readiness from TxLINE and SSE state. */
export async function GET() {
  const store = getStore();
  await store.ensureLive();
  const health = store.healthSnapshot();
  const status = health.ready ? 200 : 503;
  return NextResponse.json(health, { status });
}
