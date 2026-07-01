import { NextResponse } from "next/server";
import { getStore } from "@/lib/store";
import { receiptDTO } from "@/lib/api";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const store = getStore();
  const url = new URL(req.url);
  const marketId = url.searchParams.get("marketId");
  const id = url.searchParams.get("id");

  if (marketId) {
    const market = store.getMarket(marketId);
    const rid = market?.settlementReceiptId;
    const receipt = rid ? store.getReceipt(rid) : undefined;
    if (!receipt) return NextResponse.json({ error: "No receipt for this market yet" }, { status: 404 });
    return NextResponse.json({ receipt: receiptDTO(store, receipt) });
  }
  if (id) {
    const receipt = store.getReceipt(id);
    if (!receipt) return NextResponse.json({ error: "Receipt not found" }, { status: 404 });
    return NextResponse.json({ receipt: receiptDTO(store, receipt) });
  }
  return NextResponse.json({
    receipts: store.listReceipts().map((r) => receiptDTO(store, r)),
    version: store.version,
  });
}
