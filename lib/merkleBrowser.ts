// ─────────────────────────────────────────────────────────────────────────────
// Browser-side Merkle proof verification (WebCrypto).
//
// Mirrors lib/merkle.ts exactly — same leaf hashing, same pair hashing, same
// three-stage fold — but runs entirely in the user's browser, so a proof can be
// re-verified without trusting this server. Async because SubtleCrypto is.
// ─────────────────────────────────────────────────────────────────────────────

import type { MerkleNode, ScoresStatValidation, StatToProve } from "./types";

export async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function hashStat(stat: StatToProve): Promise<string> {
  return sha256Hex(`stat|${stat.key}|${stat.value}|${stat.period}`);
}

function hashSummary(summary: ScoresStatValidation["summary"]): Promise<string> {
  const u = summary.updateStats;
  return sha256Hex(
    `summary|${summary.fixtureId}|${summary.eventStatsSubTreeRoot}|${u.updateCount}|${u.minTimestamp}|${u.maxTimestamp}`,
  );
}

function hashPair(left: string, right: string): Promise<string> {
  return sha256Hex(left + right);
}

/** Fold a leaf hash up through a proof path to reconstruct a root. */
export async function foldProof(leafHash: string, proof: MerkleNode[]): Promise<string> {
  let acc = leafHash;
  for (const node of proof) {
    acc = node.isRightSibling ? await hashPair(acc, node.hash) : await hashPair(node.hash, acc);
  }
  return acc;
}

export interface BrowserVerification {
  ok: boolean;
  stage1StatToEvent: boolean;
  stage1Stat2ToEvent: boolean | null;
  stage2EventToSubtree: boolean;
  stage3SummaryToRoot: boolean;
  reconstructedRoot: string;
  expectedRoot: string;
}

/**
 * Verify a ScoresStatValidation chains to `expectedRoot`, entirely client-side.
 * Each stage is checked independently so the UI can show exactly where a
 * tampered proof breaks.
 */
export async function verifyValidationInBrowser(
  v: ScoresStatValidation,
  expectedRoot: string,
): Promise<BrowserVerification> {
  const stat1Leaf = await hashStat(v.statToProve);
  const stage1 = (await foldProof(stat1Leaf, v.statProof)) === v.eventStatRoot;

  let stage1b: boolean | null = null;
  if (v.statToProve2 && v.statProof2) {
    stage1b = (await foldProof(await hashStat(v.statToProve2), v.statProof2)) === v.eventStatRoot;
  }

  const stage2 =
    (await foldProof(v.eventStatRoot, v.subTreeProof)) === v.summary.eventStatsSubTreeRoot;

  const summaryLeaf = await hashSummary(v.summary);
  const reconstructedRoot = await foldProof(summaryLeaf, v.mainTreeProof);
  const stage3 = reconstructedRoot === expectedRoot;

  return {
    ok: stage1 && stage2 && stage3 && stage1b !== false,
    stage1StatToEvent: stage1,
    stage1Stat2ToEvent: stage1b,
    stage2EventToSubtree: stage2,
    stage3SummaryToRoot: stage3,
    reconstructedRoot,
    expectedRoot,
  };
}
