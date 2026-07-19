"use client";

import { useState } from "react";
import clsx from "clsx";
import type { ReceiptDTO } from "@/lib/dto";
import { verifyValidationInBrowser, type BrowserVerification } from "@/lib/merkleBrowser";
import {
  RECORDED_DEVNET_EVIDENCE,
  explorerTransaction,
  recordedEvidencePipeline,
  replayReceiptPipeline,
  type SettlementPipelineStage,
} from "@/lib/settlementPresentation";

export function SettlementPipeline({ receipt }: { receipt: ReceiptDTO }) {
  const [view, setView] = useState<"receipt" | "devnet">("receipt");
  const [verification, setVerification] = useState<BrowserVerification>(receipt.verification);
  const [tampered, setTampered] = useState(false);
  const [busy, setBusy] = useState(false);

  async function toggleTamper() {
    if (tampered) {
      setVerification(receipt.verification);
      setTampered(false);
      return;
    }
    setBusy(true);
    try {
      const clone = structuredClone(receipt.validation);
      clone.statToProve.value += 3;
      setVerification(await verifyValidationInBrowser(clone, receipt.merkleRoot));
      setTampered(true);
    } finally {
      setBusy(false);
    }
  }

  const stages = view === "receipt"
    ? replayReceiptPipeline(receipt, verification)
    : recordedEvidencePipeline(RECORDED_DEVNET_EVIDENCE);

  return (
    <section className="settlement-theater" aria-labelledby="settlement-pipeline-title">
      <header className="settlement-theater-header">
        <div>
          <span className="eyebrow">TRUST CONSOLE / FALSIFIABLE SETTLEMENT</span>
          <h2 id="settlement-pipeline-title">SETTLEMENT PROOF THEATER</h2>
        </div>
        <div className="settlement-view-switch" aria-label="Settlement evidence view">
          <button type="button" aria-pressed={view === "receipt"} className={clsx(view === "receipt" && "active")} onClick={() => setView("receipt")}>THIS RECEIPT</button>
          <button type="button" aria-pressed={view === "devnet"} className={clsx(view === "devnet" && "active")} onClick={() => setView("devnet")}>RECORDED DEVNET CPI</button>
        </div>
      </header>

      {view === "receipt" ? (
        <div className="settlement-truth-strip">
          <strong>{receipt.proofSource === "replay" ? "REPLAY PROOF: LOCAL MERKLE VERIFIED" : "TXLINE PROOF RECEIPT"}</strong>
          <span>{receipt.proofSource === "replay" ? "APPLICATION LEDGER SETTLED / NOT CPI-VERIFIED" : receipt.verificationState.replaceAll("_", " ")}</span>
          <button type="button" data-testid="tamper-proof" aria-pressed={tampered} onClick={toggleTamper} disabled={busy}>
            {busy ? "RECOMPUTING…" : tampered ? "RESTORE ORIGINAL PROOF" : "TAMPER STAT +3"}
          </button>
        </div>
      ) : (
        <div className="settlement-truth-strip settlement-truth-chain">
          <strong>RECORDED DEVNET EVIDENCE — USA v BELGIUM</strong>
          <span>REAL SETTLE_MARKET → TXORACLE VALIDATE_STAT CPI</span>
          <b>KEEPER ≠ AUTHORITY</b>
        </div>
      )}

      <Pipeline stages={stages} />

      {view === "receipt" && tampered && (
        <div className="tamper-verdict" data-testid="tamper-verdict">
          <strong>PROOF REJECTED AT PROVEN STATS</strong>
          <span>The cloned value no longer folds to the stored event root. The receipt itself was not modified.</span>
        </div>
      )}

      {view === "devnet" && <RecordedEvidence />}

      <div className="settlement-architecture" aria-label="System path">
        <span>TXLINE SSE</span><i>→</i><span>NORMALIZER</span><i>→</i><span>CURATOR + LMSR</span><i>→</i><span>POSTGRES + SCOPED SSE</span><i>→</i><span>MERKLE PROOF</span><i>→</i><span>SOLANA CPI</span>
      </div>
    </section>
  );
}

function Pipeline({ stages }: { stages: SettlementPipelineStage[] }) {
  return (
    <div className="settlement-pipeline" data-testid="settlement-pipeline">
      {stages.map((stage, index) => (
        <div className="settlement-stage-wrap" key={stage.id}>
          <article className={clsx("settlement-stage", `settlement-stage-${stage.state}`)} data-stage={stage.id} data-state={stage.state}>
            <span>{String(stage.index).padStart(2, "0")}</span>
            <div><small>{stage.state}</small><strong>{stage.label}</strong><p>{stage.detail}</p></div>
          </article>
          {index < stages.length - 1 && <i className={clsx(stage.state === "failed" && "broken")} />}
        </div>
      ))}
    </div>
  );
}

function RecordedEvidence() {
  const evidence = RECORDED_DEVNET_EVIDENCE;
  const transactions = [
    ["INITIALIZE ESCROW", evidence.transactions.initialize],
    ["DEPOSIT 100 mUSDC", evidence.transactions.deposit],
    ["NON-AUTHORITY SETTLE + CPI", evidence.transactions.settle],
    ["WINNER CLAIM", evidence.transactions.claim],
  ] as const;
  return (
    <div className="recorded-evidence" data-testid="recorded-devnet-evidence">
      <div className="recorded-addresses">
        <span><small>FINAL WHISTLE PROGRAM</small><b>{evidence.programId}</b></span>
        <span><small>TXORACLE CPI TARGET</small><b>{evidence.txoracleProgramId}</b></span>
      </div>
      <div className="recorded-transactions">
        {transactions.map(([label, signature]) => {
          const href = explorerTransaction(signature, evidence.cluster);
          return href ? <a key={label} href={href} target="_blank" rel="noreferrer"><small>{label}</small><b>{signature.slice(0, 10)}…{signature.slice(-7)}</b><span>OPEN EXPLORER ↗</span></a> : null;
        })}
      </div>
      <p>Recorded while TxLINE premium proof access was active. This evidence is separate from the Mexico–England replay receipt above.</p>
    </div>
  );
}
