"use client";

import { useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { Mono, Spinner } from "./ui";
import { formatUsdc, shortHash } from "@/lib/format";
import { statKeyLabel } from "@/lib/stats";
import { verifyValidationInBrowser, type BrowserVerification } from "@/lib/merkleBrowser";
import { ShareableProofCard } from "./ShareableProofCard";
import { useWallet } from "./WalletProvider";
import { postJson } from "./useApiData";
import type { MerkleNode } from "@/lib/types";
import type { ReceiptDTO } from "@/lib/dto";
import { SettlementPipeline } from "./SettlementPipeline";

const VALIDATION_LABEL: Record<string, string> = {
  replay_merkle_ok: "Replay · local Merkle check",
  live_proof_fetched: "TxLINE proof fetched · not CPI-verified",
  onchain_cpi_ok: "On-chain · validateStat CPI ok",
  verified_offchain: "Off-chain proof check",
  verified_onchain: "On-chain validateStat",
  failed: "Verification failed",
  proof_unavailable: "Proof unavailable",
  unverified: "Unverified",
};
const VALIDATION_TONE: Record<string, string> = {
  replay_merkle_ok: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  live_proof_fetched: "bg-whistle/15 text-whistle border-whistle/30",
  onchain_cpi_ok: "bg-grass-500/15 text-grass-300 border-grass-500/30",
  verified_offchain: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  verified_onchain: "bg-grass-500/15 text-grass-300 border-grass-500/30",
  failed: "bg-red-500/15 text-red-300 border-red-500/30",
  proof_unavailable: "bg-orange-500/15 text-orange-300 border-orange-500/30",
  unverified: "bg-white/10 text-chalk/60 border-white/10",
};

export function ProofReceipt({ receipt }: { receipt: ReceiptDTO }) {
  const v = receipt.verification;
  const created = new Date(receipt.createdAt * 1000).toUTCString();
  const { wallet, connect, connected } = useWallet();
  const [tipAmt, setTipAmt] = useState(5);
  const [tipMsg, setTipMsg] = useState<string | null>(null);
  const [tipBusy, setTipBusy] = useState(false);

  async function tip() {
    if (!wallet) return connect();
    setTipBusy(true);
    setTipMsg(null);
    try {
      const r = await postJson<{ tip: { amountWhole: number; toWallet: string } }>("/api/social", {
        action: "tip",
        wallet,
        marketId: receipt.marketId,
        amount: tipAmt,
      });
      setTipMsg(`Tipped ${r.tip.amountWhole} mUSDC to keeper ${r.tip.toWallet.slice(0, 6)}…`);
    } catch (e: any) {
      setTipMsg(e?.message ?? "Tip failed — settle with your wallet first so a keeper is recorded");
    } finally {
      setTipBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="card overflow-hidden">
        <div className="bg-gradient-to-br from-grass-600/20 to-transparent p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="label">Settlement receipt</div>
              <h1 className="display text-3xl leading-none">{receipt.matchName}</h1>
              <p className="mt-1 text-sm text-chalk/60">{receipt.competition}</p>
            </div>
            <div className="text-right">
              <span
                className={clsx(
                  "chip border",
                  VALIDATION_TONE[receipt.verificationState ?? receipt.validationStatus] ??
                    VALIDATION_TONE.unverified,
                )}
              >
                {VALIDATION_LABEL[receipt.verificationState ?? receipt.validationStatus] ??
                  receipt.validationStatus}
              </span>
            </div>
          </div>
          <div className="mt-3 inline-flex items-center gap-2 rounded-xl border border-grass-500/30 bg-grass-500/10 px-3 py-2">
            <span className="text-chalk/60">Resolved outcome:</span>
            <span className="font-semibold text-grass-300">{receipt.outcomeLabel}</span>
          </div>
        </div>
      </div>

      <SettlementPipeline receipt={receipt} />

      <div className="grid gap-4 lg:grid-cols-[1fr_280px]">
        <div className="space-y-4">

      {/* Rule & final stats */}
      <Section title="Market rule & final stats">
        <Field label="Rule">{receipt.ruleText}</Field>
        <Field label="Canonical predicate">
          <Mono className="text-chalk/80">{receipt.predicate.canonicalString}</Mono>
        </Field>
        <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
          {Object.entries(receipt.finalStats).map(([k, val]) => (
            <div key={k} className="flex items-center justify-between rounded-lg bg-pitch-900/50 px-3 py-1.5 text-sm">
              <span className="text-chalk/50">{k}</span>
              <span className="font-semibold tabular-nums">{val}</span>
            </div>
          ))}
        </div>
      </Section>

      {/* Proof chain */}
      <Section title="TxLINE proof chain">
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="Proof source">
            {receipt.proofSource === "live" ? "TxLINE live API" : receipt.proofSource === "historical" ? "TxLINE historical API" : "Captured TxLINE history + deterministic replay proof"}
          </Field>
          <Field label="Batch root from Txoracle API?">
            {receipt.rootAnchored ? (
              <span className="text-grass-300">Yes — API root (not the same as CPI success)</span>
            ) : (
              <span className="text-whistle">No — app-generated (replay mode)</span>
            )}
          </Field>
        </div>
        <Field label="Proof endpoint">
          <Mono className="text-chalk/70">{receipt.txlineProofRef}</Mono>
        </Field>
        <Field label="Daily batch Merkle root">
          <Mono className="text-chalk/80">{receipt.merkleRoot}</Mono>
        </Field>

        {receipt.proofSource === "replay" ? (
          <div className="mt-3 space-y-2">
            <ProofStage
              ok={v.stage1StatToEvent}
              title="Stage 1 — stat leaf → event stat root"
              detail={`statKey ${receipt.validation.statToProve.key} (${statKeyLabel(
                receipt.validation.statToProve.key,
              )}) = ${receipt.validation.statToProve.value}`}
            />
            {v.stage1Stat2ToEvent !== null && receipt.validation.statToProve2 && (
              <ProofStage
                ok={v.stage1Stat2ToEvent}
                title="Stage 1b — second stat leaf → event stat root"
                detail={`statKey ${receipt.validation.statToProve2.key} (${statKeyLabel(
                  receipt.validation.statToProve2.key,
                )}) = ${receipt.validation.statToProve2.value}`}
              />
            )}
            <ProofStage
              ok={v.stage2EventToSubtree}
              title="Stage 2 — event root → fixture sub-tree root"
              detail={`eventStatRoot ${shortHash(receipt.validation.eventStatRoot)} → ${shortHash(
                receipt.validation.summary.eventStatsSubTreeRoot,
              )}`}
            />
            <ProofStage
              ok={v.stage3SummaryToRoot}
              title="Stage 3 — fixture summary → daily batch root"
              detail={`reconstructed ${shortHash(v.reconstructedRoot)} = expected ${shortHash(
                v.expectedRoot,
              )}`}
            />
          </div>
        ) : (
          // Live proofs use TxLINE's internal hashing; the authoritative check is
          // the on-chain Txoracle root, not an off-chain re-hash here.
          <div className="mt-3 space-y-2">
            <div
              className={clsx(
                "rounded-lg border px-3 py-2",
                (receipt.verificationState ?? receipt.validationStatus) === "onchain_cpi_ok"
                  ? "border-grass-500/20 bg-grass-500/5"
                  : "border-whistle/20 bg-whistle/5",
              )}
            >
              <div className="flex items-start gap-2">
                <span>
                  {(receipt.verificationState ?? receipt.validationStatus) === "onchain_cpi_ok"
                    ? "✓"
                    : "·"}
                </span>
                <div className="text-sm">
                  <div className="font-medium">
                    {(receipt.verificationState ?? receipt.validationStatus) === "onchain_cpi_ok"
                      ? "On-chain CPI validated this settlement"
                      : "TxLINE proof fetched — CPI not confirmed"}
                  </div>
                  <p className="mt-0.5 text-xs text-chalk/50">
                    A live proof means the payload came from TxLINE. Only{" "}
                    <span className="mono">onchain_cpi_ok</span> means{" "}
                    <span className="mono">validateStat</span> succeeded in a real Solana tx.
                  </p>
                </div>
              </div>
            </div>
            <div className="grid gap-1.5 sm:grid-cols-2">
              <ProvenStat stat={receipt.validation.statToProve} />
              {receipt.validation.statToProve2 && <ProvenStat stat={receipt.validation.statToProve2} />}
            </div>
          </div>
        )}

        <BrowserVerify receipt={receipt} />
        <ProofPaths validation={receipt.validation} />
      </Section>

      {/* On-chain */}
      <Section title="On-chain settlement">
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="validateStat / settle_market tx">
            {(receipt.verificationState === "onchain_cpi_ok" ||
              receipt.validationStatus === "onchain_cpi_ok") &&
            receipt.settlementTx ? (
              <a
                className="break-all text-sky-300 underline decoration-sky-300/30 hover:decoration-sky-300"
                href={
                  receipt.explorerUrl ??
                  `https://explorer.solana.com/tx/${receipt.settlementTx}?cluster=devnet`
                }
                target="_blank"
                rel="noreferrer"
              >
                {receipt.settlementTx.slice(0, 20)}…explorer
              </a>
            ) : (
              <span className="text-chalk/40">No on-chain settlement tx</span>
            )}
          </Field>
          <Field label="Settlement mode">
            <span className="text-chalk/80">
              {receipt.verificationState === "onchain_cpi_ok"
                ? "Trustless CPI into Txoracle validate_stat"
                : "Application ledger settle (proof fetched / Merkle-checked)"}
            </span>
          </Field>
        </div>
      </Section>

      {/* Payout */}
      <Section title="Payout">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <PayoutStat label="Total pool" value={`${formatUsdc(receipt.payoutSummary.totalPool)} mUSDC`} />
          <PayoutStat label="Winning pool" value={`${formatUsdc(receipt.payoutSummary.winningPool)} mUSDC`} />
          <PayoutStat label="Losing pool" value={`${formatUsdc(receipt.payoutSummary.losingPool)} mUSDC`} />
          <PayoutStat label="Winning positions" value={String(receipt.payoutSummary.winners)} />
        </div>
      </Section>

      <div className="px-1 text-[11px] text-chalk/30">
        Receipt <Mono>{receipt.receiptId}</Mono> · {created} · app v{receipt.appVersion}
      </div>
        </div>

        <aside className="space-y-4">
          <ShareableProofCard receipt={receipt} />
          <div className="card p-4">
            <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">
              Tip the keeper
            </h3>
            <p className="text-xs text-muted">
              Solana culture: tip the wallet that fetched the TxLINE proof and settled this market.
            </p>
            <div className="mt-3 flex items-center gap-2">
              <input
                type="number"
                min={1}
                value={tipAmt}
                onChange={(e) => setTipAmt(Number(e.target.value))}
                className="w-16 rounded-lg border border-white/10 bg-pitch-800 px-2 py-1.5 text-sm"
              />
              {connected ? (
                <button className="btn-primary flex-1 text-xs" onClick={tip} disabled={tipBusy}>
                  {tipBusy ? <Spinner /> : `Tip $${tipAmt}`}
                </button>
              ) : (
                <button className="btn-primary flex-1 text-xs" onClick={connect}>
                  Connect
                </button>
              )}
            </div>
            {tipMsg && <p className="mt-2 text-xs text-grass-300">{tipMsg}</p>}
          </div>
        </aside>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="card p-4">
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-chalk/60">{title}</h2>
      <div className="space-y-2">{children}</div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="label">{label}</div>
      <div className="text-sm text-chalk/90">{children}</div>
    </div>
  );
}

function PayoutStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-pitch-900/50 px-3 py-2">
      <div className="label">{label}</div>
      <div className="font-semibold">{value}</div>
    </div>
  );
}

function ProvenStat({ stat }: { stat: { key: number; value: number; period: number } }) {
  return (
    <div className="flex items-center justify-between rounded-lg bg-pitch-900/50 px-3 py-1.5 text-sm">
      <span className="text-chalk/50">
        statKey <span className="mono">{stat.key}</span> · {statKeyLabel(stat.key)}
      </span>
      <span className="font-semibold tabular-nums">{stat.value}</span>
    </div>
  );
}

function ProofStage({ ok, title, detail }: { ok: boolean; title: string; detail: string }) {
  return (
    <div
      className={clsx(
        "flex items-start gap-2 rounded-lg border px-3 py-2",
        ok ? "border-grass-500/20 bg-grass-500/5" : "border-red-500/20 bg-red-500/5",
      )}
    >
      <span className={ok ? "text-grass-400" : "text-red-400"}>{ok ? "✓" : "✗"}</span>
      <div>
        <div className="text-sm font-medium">{title}</div>
        <Mono className="text-chalk/50">{detail}</Mono>
      </div>
    </div>
  );
}

/** Re-run the whole three-stage Merkle fold locally (WebCrypto) — the receipt
 *  can be checked without trusting this server at all. */
function BrowserVerify({ receipt }: { receipt: ReceiptDTO }) {
  const [res, setRes] = useState<BrowserVerification | null>(null);
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true);
    try {
      setRes(await verifyValidationInBrowser(receipt.validation, receipt.merkleRoot));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 rounded-xl border border-white/10 bg-pitch-900/40 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-sm font-medium">Don't trust us — re-verify in your browser</div>
          <p className="text-xs text-chalk/50">
            Recomputes every Merkle fold locally with WebCrypto. Or inspect it in the{" "}
            <Link href="/verify" className="text-grass-400 hover:underline">Proof Lab</Link>.
          </p>
        </div>
        <button className="btn-ghost" onClick={run} disabled={busy}>
          {busy ? <Spinner /> : res ? "Re-verify" : "Verify locally"}
        </button>
      </div>
      {res && (
        <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
          <VerifyChip ok={res.stage1StatToEvent} label="stat → event root" />
          {res.stage1Stat2ToEvent !== null && <VerifyChip ok={res.stage1Stat2ToEvent} label="stat2 → event root" />}
          <VerifyChip ok={res.stage2EventToSubtree} label="event → sub-tree" />
          <VerifyChip ok={res.stage3SummaryToRoot} label="summary → batch root" />
        </div>
      )}
      {res && !res.ok && receipt.proofSource === "live" && (
        <p className="mt-2 text-[11px] text-chalk/40">
          Live TxLINE proofs use TxLINE's internal leaf hashing — the authoritative check is the
          on-chain <span className="mono">validateStat</span> against the anchored daily root.
        </p>
      )}
    </div>
  );
}

function VerifyChip({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className={clsx(
        "chip border",
        ok
          ? "border-grass-500/30 bg-grass-500/10 text-grass-300"
          : "border-red-500/30 bg-red-500/10 text-red-300",
      )}
    >
      {ok ? "✓" : "✗"} {label}
    </span>
  );
}

function ProofPaths({ validation }: { validation: ReceiptDTO["validation"] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-3">
      <button
        onClick={() => setOpen((o) => !o)}
        className="text-xs text-grass-400 hover:underline"
      >
        {open ? "Hide" : "Show"} raw Merkle proof paths
      </button>
      {open && (
        <div className="mt-2 space-y-3">
          <PathList title="statProof" nodes={validation.statProof} />
          {validation.statProof2 && <PathList title="statProof2" nodes={validation.statProof2} />}
          <PathList title="subTreeProof" nodes={validation.subTreeProof} />
          <PathList title="mainTreeProof" nodes={validation.mainTreeProof} />
        </div>
      )}
    </div>
  );
}

function PathList({ title, nodes }: { title: string; nodes: MerkleNode[] }) {
  return (
    <div className="rounded-lg bg-pitch-900/50 p-2">
      <div className="label mb-1">{title} ({nodes.length})</div>
      <ol className="space-y-0.5">
        {nodes.map((n, i) => (
          <li key={i} className="flex items-center gap-2 text-[11px]">
            <span className="text-chalk/30">{n.isRightSibling ? "R" : "L"}</span>
            <Mono className="text-chalk/60">{n.hash}</Mono>
          </li>
        ))}
        {nodes.length === 0 && <li className="text-[11px] text-chalk/30">(empty)</li>}
      </ol>
    </div>
  );
}
