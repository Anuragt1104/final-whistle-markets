"use client";

import { useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { useApiData } from "@/components/useApiData";
import { Mono, Spinner } from "@/components/ui";
import { shortHash } from "@/lib/format";
import { verifyValidationInBrowser, type BrowserVerification } from "@/lib/merkleBrowser";
import type { ScoresStatValidation } from "@/lib/types";
import type { ReceiptDTO } from "@/lib/dto";

export default function VerifyPage() {
  const { data } = useApiData<{ receipts: ReceiptDTO[] }>("/api/receipts");
  const receipts = data?.receipts ?? [];

  const [proofText, setProofText] = useState("");
  const [rootText, setRootText] = useState("");
  const [sourceLabel, setSourceLabel] = useState<string | null>(null);
  const [result, setResult] = useState<BrowserVerification | null>(null);
  const [tampered, setTampered] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  function loadReceipt(marketId: string) {
    const r = receipts.find((x) => x.marketId === marketId);
    if (!r) return;
    setProofText(JSON.stringify(r.validation, null, 2));
    setRootText(r.merkleRoot);
    setSourceLabel(`${r.matchName} — ${r.ruleText}${r.proofSource === "live" ? " (live TxLINE proof)" : " (replay proof)"}`);
    setResult(null);
    setTampered(false);
    setErr(null);
  }

  async function run(mutate?: (v: ScoresStatValidation) => void) {
    setBusy(true);
    setErr(null);
    try {
      const v: ScoresStatValidation = JSON.parse(proofText);
      if (!v.statToProve || !v.summary || !Array.isArray(v.mainTreeProof)) {
        throw new Error("This doesn't look like a ScoresStatValidation payload");
      }
      if (mutate) mutate(v);
      setTampered(!!mutate);
      const root = rootText.trim();
      if (!root) throw new Error("Paste the expected Merkle root (daily batch root)");
      setResult(await verifyValidationInBrowser(v, root));
    } catch (e: any) {
      setResult(null);
      setErr(e?.message ?? "Verification failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <section className="card overflow-hidden">
        <div className="bg-gradient-to-br from-night-700/50 to-transparent p-5">
          <h1 className="display text-3xl leading-none">
            PROOF <span className="text-board-400">LAB</span>
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-muted">
            An independent check gate that runs <span className="text-chalk">in your browser</span>:
            paste any three-stage TxLINE-style score proof, and this page re-computes every Merkle
            fold locally with WebCrypto — stat leaf → event root → fixture sub-tree → daily batch
            root. No server round-trip, nothing to trust but the math.
          </p>
          <div className="mt-3 flex flex-wrap gap-2 text-xs">
            <span className="chip border border-white/10 bg-white/5 text-muted">stat leaf → eventStatRoot</span>
            <span className="chip border border-white/10 bg-white/5 text-muted">eventStatRoot → subTreeRoot</span>
            <span className="chip border border-white/10 bg-white/5 text-muted">summary → daily batch root (anchored on-chain)</span>
          </div>
        </div>
      </section>

      <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
        <section className="card space-y-3 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Proof payload</h2>
            {receipts.length > 0 && (
              <select
                defaultValue=""
                onChange={(e) => e.target.value && loadReceipt(e.target.value)}
                className="rounded-lg border border-white/10 bg-pitch-800 px-3 py-1.5 text-xs outline-none"
              >
                <option value="" disabled>Load from a settlement receipt…</option>
                {receipts.map((r) => (
                  <option key={r.receiptId} value={r.marketId}>
                    {r.matchName} · {r.ruleText.slice(0, 48)}
                  </option>
                ))}
              </select>
            )}
          </div>
          {sourceLabel && <p className="text-xs text-muted">Loaded: {sourceLabel}</p>}
          <textarea
            value={proofText}
            onChange={(e) => { setProofText(e.target.value); setResult(null); }}
            spellCheck={false}
            placeholder='Paste a ScoresStatValidation JSON payload (statToProve, statProof, subTreeProof, mainTreeProof, summary …)'
            className="mono h-64 w-full resize-y rounded-xl border border-white/10 bg-pitch-900/70 p-3 text-[11px] leading-relaxed outline-none placeholder:text-chalk/25"
          />
          <div>
            <div className="label mb-1">Expected daily batch Merkle root</div>
            <input
              value={rootText}
              onChange={(e) => { setRootText(e.target.value); setResult(null); }}
              spellCheck={false}
              placeholder="hex root — from the receipt, or the on-chain Txoracle daily-roots PDA"
              className="mono w-full rounded-lg border border-white/10 bg-pitch-800 px-3 py-2 text-xs outline-none placeholder:text-chalk/25"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <button className="btn-primary" onClick={() => run()} disabled={busy || !proofText}>
              {busy ? <Spinner /> : "Verify in browser"}
            </button>
            <button
              className="rounded-xl border border-red-400/30 bg-red-500/10 px-4 py-2 text-sm text-red-200 transition hover:border-red-400/60 disabled:opacity-40"
              onClick={() => run((v) => { v.statToProve = { ...v.statToProve, value: v.statToProve.value + 3 }; })}
              disabled={busy || !proofText}
              title="Bump the proven stat value by +3 and watch stage 1 break"
            >
              Tamper test (+3 goals)
            </button>
          </div>
          {err && <p className="text-xs text-red-300">{err}</p>}
        </section>

        <aside className="space-y-4">
          <div className="card p-4">
            <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">Result</h3>
            {!result ? (
              <p className="text-sm text-muted">Verify a proof to see the stage-by-stage breakdown.</p>
            ) : (
              <div className="space-y-2">
                <div
                  className={clsx(
                    "rounded-xl border px-3 py-2.5 text-sm font-semibold",
                    result.ok
                      ? "border-grass-500/40 bg-grass-500/10 text-grass-300"
                      : "border-red-500/40 bg-red-500/10 text-red-300",
                  )}
                >
                  {result.ok ? "✓ Proof chains to the expected root" : "✗ Proof does NOT verify"}
                  {tampered && <span className="ml-1 font-normal text-chalk/50">(tampered input — this is the check gate working)</span>}
                </div>
                <Stage ok={result.stage1StatToEvent} title="Stage 1 — stat leaf → event stat root" />
                {result.stage1Stat2ToEvent !== null && (
                  <Stage ok={result.stage1Stat2ToEvent} title="Stage 1b — second stat leaf → event stat root" />
                )}
                <Stage ok={result.stage2EventToSubtree} title="Stage 2 — event root → fixture sub-tree root" />
                <Stage ok={result.stage3SummaryToRoot} title="Stage 3 — fixture summary → daily batch root" />
                <div className="rounded-lg bg-pitch-900/50 p-2 text-[11px]">
                  <div className="text-muted">reconstructed root</div>
                  <Mono className="text-chalk/70">{shortHash(result.reconstructedRoot, 12)}</Mono>
                  <div className="mt-1 text-muted">expected root</div>
                  <Mono className="text-chalk/70">{shortHash(result.expectedRoot, 12)}</Mono>
                </div>
              </div>
            )}
          </div>

          <div className="card p-4 text-xs text-muted">
            <p>
              <span className="text-chalk/80">Replay receipts</span> verify fully here — the app
              generates internally consistent proofs, so all three stages chain to the root.
            </p>
            <p className="mt-2">
              <span className="text-chalk/80">Live TxLINE proofs</span> use TxLINE's internal leaf
              hashing, so the authoritative check is the on-chain{" "}
              <span className="mono">validateStat</span> instruction against the anchored
              daily-roots PDA (used in on-chain settlement mode). Stages may not re-fold with this
              page's leaf scheme — that's expected and labeled on each{" "}
              <Link href="/receipts" className="text-grass-400 hover:underline">receipt</Link>.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}

function Stage({ ok, title }: { ok: boolean; title: string }) {
  return (
    <div
      className={clsx(
        "flex items-center gap-2 rounded-lg border px-3 py-2 text-sm",
        ok ? "border-grass-500/20 bg-grass-500/5" : "border-red-500/20 bg-red-500/5",
      )}
    >
      <span className={ok ? "text-grass-400" : "text-red-400"}>{ok ? "✓" : "✗"}</span>
      <span>{title}</span>
    </div>
  );
}
