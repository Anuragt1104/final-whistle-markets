import { NextResponse } from "next/server";
import { getStore } from "@/lib/store";
import { receiptDTO } from "@/lib/api";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Permissionless settlement — anyone (any keeper) can POST here.
export async function POST(
  req: Request,
  { params }: { params: { marketId: string } },
) {
  const store = getStore();
  let settler: string | undefined;
  try {
    const body = await req.json();
    settler = typeof body?.wallet === "string" ? body.wallet : undefined;
  } catch {
    /* empty body is fine */
  }
  const outcome = await store.settleMarket(params.marketId);
  if (!outcome.ok) {
    return NextResponse.json(
      { ok: false, error: outcome.error, status: outcome.status },
      { status: 409 },
    );
  }
  if (settler) store.noteSettler(params.marketId, settler);
  return NextResponse.json({
    ok: true,
    status: outcome.status,
    receipt: outcome.receipt ? receiptDTO(store, outcome.receipt) : undefined,
    settler: settler ?? store.lastSettler.get(params.marketId),
  });
}
