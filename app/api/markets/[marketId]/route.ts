import { NextResponse } from "next/server";
import { marketDTO, positionDTO, receiptDTO } from "@/lib/api";
import { getExchangeRepository } from "@/lib/exchangeRepository";
import { DEMO_IDENTITY_COOKIE, REPLAY_SESSION_COOKIE, getRuntimeRegistry, readCookie } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ marketId: string }> },
) {
  const { marketId } = await params;
  const target = getRuntimeRegistry().resolveMarket(readCookie(req, REPLAY_SESSION_COOKIE), marketId);
  const store = target.store;
  await getExchangeRepository().hydrate(store, target.runtimeId).catch(() => undefined);
  const market = store.getMarket(marketId);
  if (!market) return NextResponse.json({ error: "Market not found" }, { status: 404 });

  const url = new URL(req.url);
  const wallet = readCookie(req, DEMO_IDENTITY_COOKIE) ?? url.searchParams.get("wallet") ?? undefined;

  const positions = store
    .positionsForMarket(market.marketId)
    .filter((p) => (wallet ? p.wallet === wallet : true))
    .map((p) => positionDTO(store, p));

  const receipt = market.settlementReceiptId
    ? receiptDTO(store, store.getReceipt(market.settlementReceiptId)!)
    : undefined;

  return NextResponse.json({
    market: marketDTO(store, market),
    positions,
    receipt,
    version: store.version,
  });
}
