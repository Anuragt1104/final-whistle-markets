import type { BrowserVerification } from "./merkleBrowser";
import type { SettlementReceipt } from "./types";

export type SettlementPipelineStageId =
  | "final_event"
  | "proven_stats"
  | "merkle_path"
  | "txoracle_cpi"
  | "escrow_result";

export type SettlementPipelineState = "pending" | "recorded" | "passed" | "failed";

export interface SettlementPipelineStage {
  id: SettlementPipelineStageId;
  index: number;
  label: string;
  detail: string;
  state: SettlementPipelineState;
}

export interface RecordedDevnetEvidence {
  fixtureId: string;
  fixtureName: string;
  cluster: "devnet";
  programId: string;
  txoracleProgramId: string;
  keeperRole: "non_authority";
  validationInstruction: "validate_stat";
  transactions: {
    initialize: string;
    deposit: string;
    settle: string;
    claim: string;
  };
}

export const RECORDED_DEVNET_EVIDENCE: RecordedDevnetEvidence = {
  fixtureId: "18193785",
  fixtureName: "USA v Belgium",
  cluster: "devnet",
  programId: "8wb9GJyG8SCJD3ScUpaXvf3pinwcU2dJPYLn4VuzHHKQ",
  txoracleProgramId: "6pW64gN1s2uqjHkn1unFeEjAwJkPGHoppGvS715wyP2J",
  keeperRole: "non_authority",
  validationInstruction: "validate_stat",
  transactions: {
    initialize: "2e4NEwQAUxtvGyzHLmqJQH5ALVgK7JXyMaAaJies1kNTMxvFF7MScSnoZ7zx4G452GffZa4LvAwShJJkNMTV9LtE",
    deposit: "2eYRCWoWbpxbsYqBpGA4yNh6ri7UN4CN9dCDWCiQVvR8M3H9uppCGTtVQ4xkmoRnjTb6kzCRfLuRLG8tSLfEjxXZ",
    settle: "3QfZDThx3AXpiaE9YvhmQ56PBciWhPBHNunBY9Pp9DUNsK4TFzWQNJ2vcZ2zCd5tAX2tYphTneEETuk8TSE247B8",
    claim: "45NZo5kkgGL7qG2mXGSjC27mGTDguY8Uu6Ed1TzeukRLsMzZrUUtFBvTfZxQwjuogWX9KVyRrSNcTzqAcGt1FY2X",
  },
};

/** Explorer links are only created for immutable, full-length Solana signatures. */
export function storedExplorerSignature(signature: string) {
  return /^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(signature);
}

export function explorerTransaction(signature: string, cluster = "devnet") {
  if (!storedExplorerSignature(signature)) return null;
  return `https://explorer.solana.com/tx/${signature}?cluster=${cluster}`;
}

export function recordedEvidencePipeline(evidence: RecordedDevnetEvidence): SettlementPipelineStage[] {
  return [
    { id: "final_event", index: 1, label: "Final event", detail: `${evidence.fixtureName} / fixture ${evidence.fixtureId}`, state: "recorded" },
    { id: "proven_stats", index: 2, label: "Proven stats", detail: "Real TxLINE score proof payload", state: "recorded" },
    { id: "merkle_path", index: 3, label: "Merkle path", detail: "Anchored Txoracle daily-roots PDA", state: "recorded" },
    { id: "txoracle_cpi", index: 4, label: "Txoracle CPI", detail: "settle_market → validate_stat", state: "passed" },
    { id: "escrow_result", index: 5, label: "Escrow result", detail: "Winner claim executed on devnet", state: "passed" },
  ];
}

function proofSequence(proofRef: string) {
  try {
    const value = Number(new URL(proofRef).searchParams.get("seq"));
    return Number.isInteger(value) && value >= 1 ? value : null;
  } catch {
    return null;
  }
}

export function replayReceiptPipeline(
  receipt: Pick<SettlementReceipt, "fixtureId" | "txlineProofRef" | "proofSource" | "verificationState" | "validation" | "settlementTx">,
  verification: BrowserVerification,
): SettlementPipelineStage[] {
  const seq = proofSequence(receipt.txlineProofRef);
  if (receipt.proofSource !== "replay") {
    const cpiPassed = receipt.verificationState === "onchain_cpi_ok"
      && storedExplorerSignature(receipt.settlementTx ?? "");
    return [
      { id: "final_event", index: 1, label: "Final event", detail: seq ? `Fixture ${receipt.fixtureId} / observed sequence ${seq}` : `Fixture ${receipt.fixtureId}`, state: seq ? "passed" : "pending" },
      { id: "proven_stats", index: 2, label: "Proven stats", detail: "Authenticated TxLINE proof payload", state: "recorded" },
      { id: "merkle_path", index: 3, label: "Merkle path", detail: "Txoracle daily root proof", state: "recorded" },
      { id: "txoracle_cpi", index: 4, label: "Txoracle CPI", detail: cpiPassed ? "validate_stat succeeded" : "Proof fetched / CPI not confirmed", state: cpiPassed ? "passed" : "pending" },
      { id: "escrow_result", index: 5, label: "Escrow result", detail: cpiPassed ? "On-chain market settled" : "Application ledger only", state: cpiPassed ? "passed" : "pending" },
    ];
  }
  const statsPassed = verification.stage1StatToEvent && verification.stage1Stat2ToEvent !== false;
  const merklePassed = statsPassed && verification.stage2EventToSubtree && verification.stage3SummaryToRoot;
  const locallySettled = receipt.proofSource === "replay"
    && receipt.verificationState === "replay_merkle_ok"
    && verification.ok;

  return [
    {
      id: "final_event", index: 1, label: "Final event",
      detail: seq ? `Fixture ${receipt.fixtureId} / observed sequence ${seq}` : `Fixture ${receipt.fixtureId}`,
      state: seq ? "passed" : "pending",
    },
    {
      id: "proven_stats", index: 2, label: "Proven stats",
      detail: statsPassed ? `Proof period ${receipt.validation.statToProve.period}` : "Tampered stat does not match the event root",
      state: statsPassed ? "passed" : "failed",
    },
    {
      id: "merkle_path", index: 3, label: "Merkle path",
      detail: !statsPassed ? "Stopped after failed stat fold" : merklePassed ? "Event → fixture → replay root" : "Proof path does not reconstruct the expected root",
      state: !statsPassed ? "pending" : merklePassed ? "passed" : "failed",
    },
    {
      id: "txoracle_cpi", index: 4, label: "Txoracle CPI",
      detail: "Replay proof is not submitted to Solana",
      state: "pending",
    },
    {
      id: "escrow_result", index: 5, label: "Escrow result",
      detail: locallySettled ? "Application ledger settled" : "Would not settle from this evidence",
      state: locallySettled ? "passed" : "pending",
    },
  ];
}
