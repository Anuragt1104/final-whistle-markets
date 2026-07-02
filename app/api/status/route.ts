import { NextResponse } from "next/server";
import { getStore } from "@/lib/store";
import { sourceStatusDTO } from "@/lib/api";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const store = getStore();
  await store.ensureLive();
  return NextResponse.json({ source: sourceStatusDTO(store), version: store.version });
}
