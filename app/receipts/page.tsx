"use client";

import Link from "next/link";
import { useApiData } from "@/components/useApiData";
import { Spinner } from "@/components/ui";
import { formatUsdc } from "@/lib/format";
import type { ReceiptDTO } from "@/lib/dto";

export default function ReceiptsListPage() {
  const { data, loading } = useApiData<{ receipts: ReceiptDTO[] }>("/api/receipts");
  const receipts = data?.receipts ?? [];

  return (
    <div className="space-y-5">
      <section className="card p-5">
        <h1 className="text-xl font-bold">Proof receipts</h1>
        <p className="mt-1 max-w-2xl text-sm text-chalk/60">
          Every settled market produces a receipt: the TxLINE proof path, the daily Merkle root, the
          final stats, and the payout. A traceable record of the outcome without trusting an external
          oracle.
        </p>
      </section>

      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-chalk/60">
          Settled markets ({receipts.length})
        </h2>
        {loading && <Spinner />}
      </div>

      {receipts.length === 0 ? (
        <div className="card p-8 text-center text-sm text-chalk/50">
          No settled markets yet. Settle one from the{" "}
          <Link href="/keeper" className="text-grass-400 hover:underline">
            keeper dashboard
          </Link>{" "}
          after running a match replay.
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {receipts.map((r) => (
            <Link key={r.receiptId} href={`/receipts/${r.marketId}`} className="card block p-4 transition hover:border-white/15">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">{r.matchName}</span>
                <span className="chip border border-grass-500/20 bg-grass-500/10 text-grass-300 text-[10px]">
                  {r.validationStatus.replace("_", " ")}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-chalk/50">{r.ruleText}</p>
              <div className="mt-2 flex items-center justify-between text-sm">
                <span className="text-chalk/60">
                  → <span className="font-semibold text-grass-300">{r.outcomeLabel}</span>
                </span>
                <span className="mono text-chalk/40">{formatUsdc(r.payoutSummary.totalPool)} mUSDC</span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
