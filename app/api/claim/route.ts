import { NextResponse } from "next/server";
import { getStore } from "@/lib/store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  const store = getStore();
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const { positionId, wallet } = body ?? {};
  if (!positionId || !wallet) {
    return NextResponse.json({ error: "positionId and wallet are required" }, { status: 400 });
  }
  try {
    const { tx, payout } = store.claim(positionId, wallet);
    return NextResponse.json({ ok: true, tx, payout });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message ?? "Claim failed" }, { status: 409 });
  }
}
