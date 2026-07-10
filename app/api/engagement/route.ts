import { NextResponse } from "next/server";
import { getStore } from "@/lib/store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const store = getStore();
  await store.ensureLive();
  const url = new URL(req.url);
  const wallet = url.searchParams.get("wallet");
  const fixtureId = url.searchParams.get("fixtureId");
  return NextResponse.json({
    board: store.whistleboard(25),
    profile: wallet ? store.profileDTO(wallet) : null,
    sentiment: fixtureId ? store.sentimentForFixture(fixtureId) : store.recentSentiment(40),
    matchPass: wallet && fixtureId ? store.getMatchPass(fixtureId, wallet) : null,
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
  const { action, wallet } = body ?? {};
  if (!wallet) return NextResponse.json({ error: "wallet required" }, { status: 400 });
  try {
    if (action === "shield") {
      store.useStreakShield(wallet);
      return NextResponse.json({ ok: true, profile: store.profileDTO(wallet) });
    }
    // ensure profile / daily login
    store.ensureProfile(wallet);
    return NextResponse.json({ ok: true, profile: store.profileDTO(wallet) });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message ?? "Failed" }, { status: 400 });
  }
}
