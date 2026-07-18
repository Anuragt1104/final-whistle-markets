import { NextResponse } from "next/server";
import { getExchangeRepository } from "@/lib/exchangeRepository";
import { DEMO_IDENTITY_COOKIE, REPLAY_SESSION_COOKIE, demoIdentity, getRuntimeRegistry, readCookie } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  const positionId = String(body?.positionId ?? "");
  if (!positionId) return NextResponse.json({ error: "positionId is required" }, { status: 400 });
  const identity = demoIdentity(readCookie(req, DEMO_IDENTITY_COOKIE), String(body?.wallet ?? "") || null);
  const replaySession = readCookie(req, REPLAY_SESSION_COOKIE);
  const registry = getRuntimeRegistry();
  const replay = registry.getReplay(replaySession);
  const target = replay?.store.positions.has(positionId)
    ? { runtimeId: replay.runtimeId, store: replay.store }
    : { runtimeId: "live" as const, store: registry.live };
  try {
    const result = await getExchangeRepository().transact(target.store, target.runtimeId, () => target.store.claim(positionId, identity));
    const response = NextResponse.json({ ok: true, ...result, runtimeId: target.runtimeId });
    response.cookies.set(DEMO_IDENTITY_COOKIE, identity, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 30 * 24 * 60 * 60 });
    return response;
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Claim failed" }, { status: 409 });
  }
}
