import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Shallow Railway readiness probe: never blocks on TxLINE, news, or Postgres. */
export async function GET() {
  return NextResponse.json({ ready: true, service: "final-whistle-markets", now: Date.now(), uptimeSec: Math.round(process.uptime()) });
}
