"use client";

import Link from "next/link";
import { motion } from "framer-motion";
import { useApiData } from "@/components/useApiData";
import { Spinner } from "@/components/ui";
import { formatVolume } from "@/lib/format";
import type { ReceiptDTO } from "@/lib/dto";

export default function ReceiptsListPage() {
  const { data, loading } = useApiData<{ receipts: ReceiptDTO[] }>("/api/receipts");
  const receipts = data?.receipts ?? [];

  return (
    <div className="space-y-5">
      <section className="card overflow-hidden">
        <div className="bg-gradient-to-br from-night-700/50 to-transparent p-5">
          <h1 className="display text-3xl leading-none">
            PROOF <span className="text-board-400">RECEIPTS</span>
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-muted">
            Every settled market leaves a receipt: the TxLINE proof path, the on-chain-anchored
            Merkle root, the final stats, and the payout. The referee's decision, with the
            paperwork to prove it — no trust in us required.
          </p>
        </div>
      </section>

      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">
          Settled markets ({receipts.length})
        </h2>
        {loading && <Spinner />}
      </div>

      {receipts.length === 0 ? (
        <div className="card p-8 text-center text-sm text-muted">
          Nothing settled yet. When a match finishes, settle its markets from the{" "}
          <Link href="/keeper" className="text-grass-400 hover:underline">keeper</Link> and the
          receipts land here.
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {receipts.map((r, i) => (
            <motion.div
              key={r.receiptId}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: Math.min(i * 0.04, 0.3) }}
            >
              <Link href={`/receipts/${r.marketId}`} className="card block p-4 transition hover:border-white/15">
                <div className="flex items-center justify-between gap-2">
                  <span className="display truncate text-lg leading-tight">{r.matchName}</span>
                  <span className="chip shrink-0 border border-grass-500/25 bg-grass-500/10 text-[10px] text-grass-300">
                    {r.rootAnchored ? "proof · on-chain root" : "proof · replay"}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-xs text-muted">{r.ruleText}</p>
                <div className="mt-2 flex items-center justify-between text-sm">
                  <span className="text-muted">
                    → <span className="font-semibold text-grass-300">{r.outcomeLabel}</span>
                  </span>
                  <span className="mono text-muted/70">{formatVolume(r.payoutSummary.totalPool)}</span>
                </div>
              </Link>
            </motion.div>
          ))}
        </div>
      )}
    </div>
  );
}
