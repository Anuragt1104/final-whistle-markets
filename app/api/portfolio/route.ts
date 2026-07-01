import { NextResponse } from "next/server";
import { getStore } from "@/lib/store";
import { portfolioDTO } from "@/lib/api";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const store = getStore();
  const wallet = new URL(req.url).searchParams.get("wallet");
  if (!wallet) return NextResponse.json({ error: "wallet is required" }, { status: 400 });
  return NextResponse.json({ portfolio: portfolioDTO(store, wallet), version: store.version });
}
