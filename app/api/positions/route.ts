import { NextResponse } from "next/server";
import { portfolioDTO } from "@/lib/api";
import { getExchangeRepository } from "@/lib/exchangeRepository";
import { DEMO_IDENTITY_COOKIE, REPLAY_SESSION_COOKIE, demoIdentity, getRuntimeRegistry, readCookie } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Positions for a wallet (kept for the match page). Full portfolio incl. balance
// and P&L is available at /api/portfolio.
export async function GET(req: Request) {
  const requested = new URL(req.url).searchParams.get("wallet");
  if (!requested) return NextResponse.json({ positions: [] });
  const wallet = demoIdentity(readCookie(req, DEMO_IDENTITY_COOKIE), requested);
  const registry = getRuntimeRegistry();
  await registry.live.ensureLive();
  const replay = registry.getReplay(readCookie(req, REPLAY_SESSION_COOKIE));
  const store = replay?.store ?? registry.live;
  const runtimeId = replay?.runtimeId ?? "live";
  await getExchangeRepository().hydrate(store, runtimeId);
  const portfolio = portfolioDTO(store, wallet);
  const response = NextResponse.json({
    positions: portfolio.positions,
    balance: portfolio.balance,
    version: store.version,
  });
  response.cookies.set(DEMO_IDENTITY_COOKIE, wallet, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 30 * 24 * 60 * 60 });
  return response;
}
