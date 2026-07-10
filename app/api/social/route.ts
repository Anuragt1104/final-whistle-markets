import { NextResponse } from "next/server";
import { getStore } from "@/lib/store";
import { USDC_UNIT } from "@/lib/config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const store = getStore();
  return NextResponse.json({
    squads: store.listSquads().map((s) => ({
      ...s,
      vaultWhole: s.vaultBalance / USDC_UNIT,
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
    if (action === "join") {
      const s = store.joinSquad(body.squadId, body.wallet, Number(body.deposit ?? 0));
      return NextResponse.json({ ok: true, squad: { ...s, vaultWhole: s.vaultBalance / USDC_UNIT } });
    }
    if (action === "pass") {
      const pass = store.buyMatchPass(String(body.fixtureId), String(body.wallet));
      return NextResponse.json({ ok: true, pass });
    }
    if (action === "tip") {
      const tip = store.tipKeeper(String(body.wallet), String(body.marketId), Number(body.amount));
      return NextResponse.json({
        ok: true,
        tip: { ...tip, amountWhole: tip.amount / USDC_UNIT },
      });
    }
    // create squad
    const s = store.createSquad(String(body.name ?? ""), String(body.wallet), body.basket ?? []);
    return NextResponse.json({ ok: true, squad: { ...s, vaultWhole: 0 } });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message ?? "Failed" }, { status: 400 });
  }
}
