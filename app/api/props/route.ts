import { NextResponse } from "next/server";
import { getStore } from "@/lib/store";
import { marketDTO } from "@/lib/api";
import type { CustomPropParams } from "@/lib/predicate";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// List every user-authored prop / insurance market.
export async function GET() {
  const store = getStore();
  await store.ensureLive();
  return NextResponse.json({
    props: store.listCustomMarkets().map((m) => marketDTO(store, m)),
    version: store.version,
  });
}

// Create a custom parametric prop, e.g. "home_corners + away_corners > 10".
// Body: { fixtureId, wallet, statA, statB?, combinator, comparison, threshold,
//         title?, side?, stake? }
// `stake` (whole mUSDC) is optional collateral the author immediately locks on
// `side` — the parametric-insurance flow (premium in, automatic payout on proof).
export async function POST(req: Request) {
  const store = getStore();
  await store.ensureLive();
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const { fixtureId, wallet } = body ?? {};
  if (!fixtureId || !wallet) {
    return NextResponse.json({ error: "fixtureId and wallet are required" }, { status: 400 });
  }
  const params: CustomPropParams = {
    statA: Number(body.statA),
    statB: body.statB !== undefined && body.statB !== null ? Number(body.statB) : undefined,
    combinator: body.combinator ?? "single",
    comparison: body.comparison,
    threshold: Number(body.threshold),
    title: typeof body.title === "string" ? body.title : undefined,
  };
  const side = body.side === "no" ? "no" : "yes";
  const stake = Number(body.stake);
  try {
    const { market, trade } = store.createCustomProp(String(fixtureId), String(wallet), params, {
      side,
      stake: Number.isFinite(stake) && stake > 0 ? stake : undefined,
    });
    return NextResponse.json({ ok: true, market: marketDTO(store, market), trade });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message ?? "Failed to create prop" }, { status: 400 });
  }
}
