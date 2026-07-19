import { NextResponse } from "next/server";
import { receiptDTO } from "@/lib/api";
import { getExchangeRepository } from "@/lib/exchangeRepository";
import { REPLAY_SESSION_COOKIE, getRuntimeRegistry, readCookie } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Permissionless settlement — anyone (any keeper) can POST here.
export async function POST(
  req: Request,
  { params }: { params: Promise<{ marketId: string }> },
) {
  const { marketId } = await params;
  const target = getRuntimeRegistry().resolveMarket(readCookie(req, REPLAY_SESSION_COOKIE), marketId);
  const store = target.store;
  let settler: string | undefined;
  try {
    const body = await req.json();
    settler = typeof body?.wallet === "string" ? body.wallet : undefined;
  } catch {
    /* empty body is fine */
  }
  const outcome = await getExchangeRepository().transact(store, target.runtimeId, () => store.settleMarket(marketId));
  if (!outcome.ok) {
    return NextResponse.json(
      { ok: false, error: outcome.error, status: outcome.status },
      { status: 409 },
    );
  }
  if (settler) store.noteSettler(marketId, settler);
  return NextResponse.json({
    ok: true,
    status: outcome.status,
    receipt: outcome.receipt ? receiptDTO(store, outcome.receipt) : undefined,
    settler: settler ?? store.lastSettler.get(marketId),
  });
}
