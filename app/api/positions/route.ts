import { NextResponse } from "next/server";
import { getStore } from "@/lib/store";
import { portfolioDTO } from "@/lib/api";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Positions for a wallet (kept for the match page). Full portfolio incl. balance
// and P&L is available at /api/portfolio.
export async function GET(req: Request) {
  const store = getStore();
  const wallet = new URL(req.url).searchParams.get("wallet");
  if (!wallet) return NextResponse.json({ positions: [] });
  const portfolio = portfolioDTO(store, wallet);
  return NextResponse.json({
    positions: portfolio.positions,
    balance: portfolio.balance,
    version: store.version,
  });
}
