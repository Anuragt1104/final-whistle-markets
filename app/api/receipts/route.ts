import { NextResponse } from "next/server";
import { receiptDTO } from "@/lib/api";
import { getExchangeRepository } from "@/lib/exchangeRepository";
import { REPLAY_SESSION_COOKIE, getRuntimeRegistry, readCookie } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const marketId = url.searchParams.get("marketId");
  const id = url.searchParams.get("id");
  const registry = getRuntimeRegistry();
  const replay = registry.getReplay(readCookie(req, REPLAY_SESSION_COOKIE));
  const target = marketId
    ? registry.resolveMarket(readCookie(req, REPLAY_SESSION_COOKIE), marketId)
    : replay ? { runtimeId: replay.runtimeId, store: replay.store } : { runtimeId: "live" as const, store: registry.live };
  const store = target.store;
  await getExchangeRepository().hydrate(store, target.runtimeId).catch(() => undefined);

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
