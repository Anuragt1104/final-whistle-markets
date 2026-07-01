import { NextResponse } from "next/server";
import { getStore } from "@/lib/store";
import { positionDTO } from "@/lib/api";
import { USDC_UNIT } from "@/lib/config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const store = getStore();
  const url = new URL(req.url);
  const wallet = url.searchParams.get("wallet");
  if (!wallet) return NextResponse.json({ positions: [] });
  const positions = store.positionsForWallet(wallet).map((p) => positionDTO(store, p));
  return NextResponse.json({ positions, version: store.version });
}

export async function POST(req: Request) {
  const store = getStore();
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const { marketId, wallet, outcome } = body ?? {};
  // Client sends whole USDC; store works in base units (6 decimals).
  const amountWhole = Number(body?.amount);
  if (!marketId || !wallet || !outcome) {
    return NextResponse.json({ error: "marketId, wallet, outcome and amount are required" }, { status: 400 });
  }
  if (!Number.isFinite(amountWhole) || amountWhole <= 0) {
    return NextResponse.json({ error: "amount must be a positive number" }, { status: 400 });
  }
  try {
    const position = store.enterPosition({
      marketId,
      wallet,
      outcome,
      amount: Math.round(amountWhole * USDC_UNIT),
    });
    return NextResponse.json({ ok: true, position: positionDTO(store, position) });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message ?? "Failed to enter position" }, { status: 409 });
  }
}
