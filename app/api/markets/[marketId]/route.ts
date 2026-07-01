import { NextResponse } from "next/server";
import { getStore } from "@/lib/store";
import { marketDTO, positionDTO, receiptDTO } from "@/lib/api";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  req: Request,
  { params }: { params: { marketId: string } },
) {
  const store = getStore();
  const market = store.getMarket(params.marketId);
  if (!market) return NextResponse.json({ error: "Market not found" }, { status: 404 });

  const url = new URL(req.url);
  const wallet = url.searchParams.get("wallet") ?? undefined;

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
