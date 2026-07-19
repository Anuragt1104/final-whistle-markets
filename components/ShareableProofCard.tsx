"use client";

import { useRef, useState } from "react";
import { Mono } from "./ui";
import { shortHash } from "@/lib/format";
import type { ReceiptDTO } from "@/lib/dto";

/** Shareable proof card — the cultural meme: show me the receipt. */
export function ShareableProofCard({ receipt }: { receipt: ReceiptDTO }) {
  const ref = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);

  async function copyLink() {
    const url = `${window.location.origin}/receipts/${receipt.marketId}`;
    await navigator.clipboard.writeText(
      `Final Whistle proof · ${receipt.matchName} → ${receipt.outcomeLabel}\nRoot ${shortHash(receipt.merkleRoot, 10)}\n${url}`,
    );
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="space-y-2">
      <div
        ref={ref}
        className="overflow-hidden rounded-2xl border border-grass-500/30 bg-gradient-to-br from-night-800 to-night-900 p-5"
      >
        <div className="label text-grass-400/80">TxLINE proof receipt</div>
        <div className="display mt-1 text-2xl leading-none">{receipt.matchName}</div>
        <div className="mt-3 inline-flex items-center gap-2 rounded-xl border border-grass-500/40 bg-grass-500/10 px-3 py-2">
          <span className="text-sm text-chalk/60">Resolved</span>
          <span className="font-bold text-grass-300">{receipt.outcomeLabel}</span>
        </div>
        <p className="mt-3 line-clamp-2 text-xs text-muted">{receipt.ruleText}</p>
        <div className="mt-4 grid gap-1 text-[11px]">
          <div className="flex justify-between gap-2">
            <span className="text-muted">Merkle root</span>
            <Mono className="text-chalk/70">{shortHash(receipt.merkleRoot, 12)}</Mono>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-muted">Anchored</span>
            <span className={receipt.verificationState === "onchain_cpi_ok" ? "text-grass-300" : "text-whistle"}>
              {receipt.verificationState === "onchain_cpi_ok"
                ? "on-chain CPI"
                : receipt.rootAnchored
                  ? "TxLINE root (not CPI)"
                  : "replay root"}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-muted">Verify</span>
            <span className="text-chalk/60">final-whistle · /verify</span>
          </div>
        </div>
      </div>
      <button className="btn-ghost w-full text-xs" onClick={copyLink}>
        {copied ? "Copied share text ✓" : "Copy shareable proof card"}
      </button>
    </div>
  );
}
