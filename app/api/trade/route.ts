import { NextResponse } from "next/server";
import { getExchangeRepository } from "@/lib/exchangeRepository";
import { DEMO_IDENTITY_COOKIE, REPLAY_SESSION_COOKIE, demoIdentity, getRuntimeRegistry, readCookie } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function target(req: Request, marketId: string) {
  return getRuntimeRegistry().resolveMarket(readCookie(req, REPLAY_SESSION_COOKIE), marketId);
}

/** Compatibility quote wrapper. New clients use POST /api/trades/quote. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const marketId = url.searchParams.get("marketId") ?? "";
  const outcome = url.searchParams.get("outcome") ?? "";
  const amount = Number(url.searchParams.get("amount"));
  const identity = demoIdentity(readCookie(req, DEMO_IDENTITY_COOKIE));
  try {
    await getRuntimeRegistry().live.ensureLive();
    const runtime = target(req, marketId);
    const quote = await getExchangeRepository().quote(runtime.store, runtime.runtimeId, { marketId, outcome, amount, walletId: identity, side: "buy" });
    const response = NextResponse.json(quote);
    response.cookies.set(DEMO_IDENTITY_COOKIE, identity, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 30 * 24 * 60 * 60 });
    return response;
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Quote failed" }, { status: 409 });
  }
}

/** Compatibility execution wrapper. It still uses repository idempotency and locking. */
export async function POST(req: Request) {
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  const marketId = String(body?.marketId ?? "");
  const outcome = String(body?.outcome ?? "");
  if (!marketId || !outcome) return NextResponse.json({ error: "marketId and outcome are required" }, { status: 400 });
  const identity = demoIdentity(readCookie(req, DEMO_IDENTITY_COOKIE), String(body?.wallet ?? "") || null);
  try {
    await getRuntimeRegistry().live.ensureLive();
    const runtime = target(req, marketId);
    const repository = getExchangeRepository();
    const command = {
      marketId, outcome, walletId: identity, side: body?.side === "sell" ? "sell" as const : "buy" as const,
      amount: body?.amount === undefined ? undefined : Number(body.amount),
      shares: body?.shares === undefined ? undefined : Number(body.shares),
    };
    const quote = await repository.quote(runtime.store, runtime.runtimeId, command);
    const fill = await repository.execute(runtime.store, runtime.runtimeId, {
      ...command, expectedRevision: quote.revision,
      clientOrderId: String(body?.clientOrderId ?? crypto.randomUUID()),
    });
    const response = NextResponse.json({ ok: true, ...fill });
    response.cookies.set(DEMO_IDENTITY_COOKIE, identity, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 30 * 24 * 60 * 60 });
    return response;
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Trade failed" }, { status: 409 });
  }
}
