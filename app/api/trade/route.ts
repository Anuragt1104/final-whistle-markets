import { NextResponse } from "next/server";
import { getStore } from "@/lib/store";
import { USDC_UNIT } from "@/lib/config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Buy or sell outcome shares against the market's LMSR AMM.
//   buy:  { marketId, wallet, outcome, side: "buy",  amount }   amount = whole mUSDC to spend
//   sell: { marketId, wallet, outcome, side: "sell", shares }   shares  = shares to sell
export async function POST(req: Request) {
  const store = getStore();
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const { marketId, wallet, outcome, side } = body ?? {};
  if (!marketId || !wallet || !outcome) {
    return NextResponse.json({ error: "marketId, wallet and outcome are required" }, { status: 400 });
  }
  try {
    if (side === "sell") {
      const shares = Number(body?.shares);
      if (!Number.isFinite(shares) || shares <= 0) {
        return NextResponse.json({ error: "shares must be positive" }, { status: 400 });
      }
      const res = store.sell(marketId, wallet, outcome, shares);
      return NextResponse.json({ ok: true, side: "sell", ...res });
    }
    const amount = Number(body?.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: "amount must be positive" }, { status: 400 });
    }
    const res = store.buy(marketId, wallet, outcome, amount);
    return NextResponse.json({ ok: true, side: "buy", ...res });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message ?? "Trade failed" }, { status: 409 });
  }
}

// Preview a buy without executing: ?marketId=&outcome=&amount=
export async function GET(req: Request) {
  const store = getStore();
  const url = new URL(req.url);
  const marketId = url.searchParams.get("marketId");
  const outcome = url.searchParams.get("outcome");
  const amount = Number(url.searchParams.get("amount"));
  if (!marketId || !outcome || !Number.isFinite(amount) || amount <= 0) {
    return NextResponse.json({ error: "marketId, outcome and amount required" }, { status: 400 });
  }
  try {
    const q = store.quoteBuy(marketId, outcome, amount);
    return NextResponse.json({
      shares: q.shares,
      cost: Math.round(q.cost * USDC_UNIT),
      avgPrice: q.avgPrice,
      pricesAfter: q.pricesAfter,
    });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message ?? "Quote failed" }, { status: 409 });
  }
}
