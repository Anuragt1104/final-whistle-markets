import { NextResponse } from "next/server";
import { getStore } from "@/lib/store";
import { USDC_UNIT } from "@/lib/config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const store = getStore();
  const wallet = new URL(req.url).searchParams.get("wallet");
  if (!wallet) return NextResponse.json({ error: "wallet required" }, { status: 400 });
  return NextResponse.json({
    parlays: store.parlaysForWallet(wallet).map((p) => ({
      ...p,
      stakeWhole: p.stake / USDC_UNIT,
      potentialWhole: p.potentialPayout / USDC_UNIT,
    })),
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
  const { action } = body ?? {};
  try {
    if (action === "claim") {
      const { parlayId, wallet } = body;
      const r = store.claimParlay(parlayId, wallet);
      return NextResponse.json({ ok: true, ...r });
    }
    const { wallet, fixtureId, legs, stake } = body;
    if (!wallet || !fixtureId || !Array.isArray(legs)) {
      return NextResponse.json({ error: "wallet, fixtureId, legs required" }, { status: 400 });
    }
    const parlay = store.createParlay(wallet, String(fixtureId), legs, Number(stake));
    return NextResponse.json({
      ok: true,
      parlay: {
        ...parlay,
        stakeWhole: parlay.stake / USDC_UNIT,
        potentialWhole: parlay.potentialPayout / USDC_UNIT,
      },
    });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message ?? "Parlay failed" }, { status: 400 });
  }
}
