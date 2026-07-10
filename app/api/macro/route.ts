import { NextResponse } from "next/server";
import { getStore } from "@/lib/store";
import { marketDTO } from "@/lib/api";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const store = getStore();
  await store.ensureLive();
  return NextResponse.json({
    markets: store.listMacroMarkets().map((m) => marketDTO(store, m)),
    version: store.version,
  });
}

export async function POST(req: Request) {
  const store = getStore();
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const { marketId, winningOutcome, wallet } = body ?? {};
  if (!marketId || !winningOutcome) {
    return NextResponse.json({ error: "marketId and winningOutcome required" }, { status: 400 });
  }
  const r = store.settleMacro(String(marketId), String(winningOutcome), wallet);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 409 });
  return NextResponse.json({ ok: true, status: r.status });
}
