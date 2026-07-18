import { NextResponse } from "next/server";
import { getExchangeRepository, StaleQuoteError } from "@/lib/exchangeRepository";
import { DEMO_IDENTITY_COOKIE, REPLAY_SESSION_COOKIE, demoIdentity, getRuntimeRegistry, readCookie } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body?.marketId || !body?.outcome || !body?.clientOrderId || !Number.isInteger(Number(body.expectedRevision))) {
    return NextResponse.json({ error: "marketId, outcome, clientOrderId and expectedRevision are required" }, { status: 400 });
  }
  const identity = demoIdentity(readCookie(req, DEMO_IDENTITY_COOKIE), String(body.wallet ?? "") || null);
  const registry = getRuntimeRegistry();
  await registry.live.ensureLive();
  const target = registry.resolveMarket(readCookie(req, REPLAY_SESSION_COOKIE), String(body.marketId));
  try {
    const fill = await getExchangeRepository().execute(target.store, target.runtimeId, {
      marketId: String(body.marketId), walletId: identity, outcome: String(body.outcome),
      side: body.side === "sell" ? "sell" : "buy",
      amount: body.amount === undefined ? undefined : Number(body.amount),
      shares: body.shares === undefined ? undefined : Number(body.shares),
      expectedRevision: Number(body.expectedRevision), clientOrderId: String(body.clientOrderId),
    });
    const response = NextResponse.json({ ok: true, ...fill, runtimeId: target.runtimeId, wallet: identity });
    response.cookies.set(DEMO_IDENTITY_COOKIE, identity, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 30 * 24 * 60 * 60 });
    return response;
  } catch (error) {
    const status = error instanceof StaleQuoteError ? 409 : 422;
    return NextResponse.json({
      error: error instanceof Error ? error.message : "Trade failed",
      ...(error instanceof StaleQuoteError ? { code: "STALE_QUOTE", currentRevision: error.currentRevision } : {}),
    }, { status });
  }
}
