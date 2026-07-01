// ─────────────────────────────────────────────────────────────────────────────
// Three-stage Merkle proofs, mirroring TxLINE's ScoresStatValidation.
//
//   stat leaf ──statProof──▶ eventStatRoot
//   eventStatRoot ──subTreeProof──▶ eventStatsSubTreeRoot (the fixture summary)
//   summary leaf ──mainTreeProof──▶ mainRoot (the daily batch root anchored
//                                             on-chain by the Txoracle program)
//
// In REPLAY mode we *generate* a fully self-consistent proof so the receipt
// shows a real, verifiable proof chain. In LIVE mode TxLINE returns the proof
// and the authoritative check is the on-chain validateStat CPI; the same
// verifier here can sanity-check the chaining off-chain.
// ─────────────────────────────────────────────────────────────────────────────

import { createHash } from "node:crypto";
import type { MerkleNode, ScoresStatValidation, StatToProve } from "./types";

export function sha256Hex(input: string | Buffer): string {
  return createHash("sha256").update(input).digest("hex");
}

/** Hash of a single stat leaf — canonical and order-independent. */
export function hashStat(stat: StatToProve): string {
  return sha256Hex(`stat|${stat.key}|${stat.value}|${stat.period}`);
}

function hashSummary(summary: ScoresStatValidation["summary"]): string {
  const u = summary.updateStats;
  return sha256Hex(
    `summary|${summary.fixtureId}|${summary.eventStatsSubTreeRoot}|${u.updateCount}|${u.minTimestamp}|${u.maxTimestamp}`,
  );
}

function hashPair(left: string, right: string): string {
  return sha256Hex(Buffer.from(left + right, "utf8"));
}

interface Tree {
  root: string;
  proofFor: (leafIndex: number) => MerkleNode[];
}

/**
 * Build a Merkle tree over pre-hashed leaves. Odd levels duplicate the last
 * node (standard). Returns the root and a proof generator.
 */
export function buildTree(leaves: string[]): Tree {
  if (leaves.length === 0) {
    const root = sha256Hex("empty");
    return { root, proofFor: () => [] };
  }
  // levels[0] = leaves, levels[n] = [root]
  const levels: string[][] = [leaves.slice()];
  while (levels[levels.length - 1].length > 1) {
    const prev = levels[levels.length - 1];
    const next: string[] = [];
    for (let i = 0; i < prev.length; i += 2) {
      const left = prev[i];
      const right = i + 1 < prev.length ? prev[i + 1] : prev[i]; // duplicate last
      next.push(hashPair(left, right));
    }
    levels.push(next);
  }
  const root = levels[levels.length - 1][0];

  const proofFor = (leafIndex: number): MerkleNode[] => {
    const proof: MerkleNode[] = [];
    let idx = leafIndex;
    for (let level = 0; level < levels.length - 1; level++) {
      const nodes = levels[level];
      const isRightNode = idx % 2 === 1;
      const siblingIdx = isRightNode ? idx - 1 : idx + 1;
      const sibling = siblingIdx < nodes.length ? nodes[siblingIdx] : nodes[idx];
      proof.push({ hash: sibling, isRightSibling: !isRightNode });
      idx = Math.floor(idx / 2);
    }
    return proof;
  };

  return { root, proofFor };
}

/** Fold a leaf hash up through a proof path to reconstruct a root. */
export function foldProof(leafHash: string, proof: MerkleNode[]): string {
  let acc = leafHash;
  for (const node of proof) {
    acc = node.isRightSibling ? hashPair(acc, node.hash) : hashPair(node.hash, acc);
  }
  return acc;
}

export interface VerificationDetail {
  ok: boolean;
  stage1StatToEvent: boolean;
  stage1Stat2ToEvent: boolean | null;
  stage2EventToSubtree: boolean;
  stage3SummaryToRoot: boolean;
  reconstructedRoot: string;
  expectedRoot: string;
}

/**
 * Verify a ScoresStatValidation chains all the way to `expectedRoot`.
 * Checks every stage independently so the receipt/keeper UI can show *where*
 * a proof would fail.
 */
export function verifyValidation(
  v: ScoresStatValidation,
  expectedRoot: string,
): VerificationDetail {
  const stat1Leaf = hashStat(v.statToProve);
  const stage1 = foldProof(stat1Leaf, v.statProof) === v.eventStatRoot;

  let stage1b: boolean | null = null;
  if (v.statToProve2 && v.statProof2) {
    stage1b = foldProof(hashStat(v.statToProve2), v.statProof2) === v.eventStatRoot;
  }

  const stage2 = foldProof(v.eventStatRoot, v.subTreeProof) === v.summary.eventStatsSubTreeRoot;

  const summaryLeaf = hashSummary(v.summary);
  const reconstructedRoot = foldProof(summaryLeaf, v.mainTreeProof);
  const stage3 = reconstructedRoot === expectedRoot;

  const ok = stage1 && stage2 && stage3 && stage1b !== false;
  return {
    ok,
    stage1StatToEvent: stage1,
    stage1Stat2ToEvent: stage1b,
    stage2EventToSubtree: stage2,
    stage3SummaryToRoot: stage3,
    reconstructedRoot,
    expectedRoot,
  };
}

// ── Replay proof generator ──────────────────────────────────────────────────

export interface GenerateProofInput {
  fixtureId: number;
  ts: number;
  /** All 8 full-match stat leaves present in the final score event. */
  eventStats: StatToProve[];
  /** Index (into eventStats) of the primary stat to prove. */
  statIndex: number;
  /** Optional index of a second stat (two-stat predicates). */
  statIndex2?: number;
  /** Synthetic sibling event roots, to give the subtree proof real depth. */
  siblingEventRoots: string[];
  /** Synthetic sibling fixture-summary leaves, for main-tree depth. */
  siblingSummaryLeaves: string[];
  updateCount: number;
  minTimestamp: number;
  maxTimestamp: number;
}

export interface GeneratedProof {
  validation: ScoresStatValidation;
  mainRoot: string;
}

/**
 * Build a genuine, internally-consistent three-stage proof for a synthetic
 * (replay) match. The returned `mainRoot` is what an honest oracle would anchor
 * on-chain; in replay mode it is app-generated (clearly labeled in the receipt).
 */
export function generateProof(input: GenerateProofInput): GeneratedProof {
  // Stage 1: the score event's stat tree.
  const statLeaves = input.eventStats.map(hashStat);
  const eventTree = buildTree(statLeaves);
  const eventStatRoot = eventTree.root;

  const statProof = eventTree.proofFor(input.statIndex);
  const statToProve = input.eventStats[input.statIndex];

  let statToProve2: StatToProve | undefined;
  let statProof2: MerkleNode[] | undefined;
  if (input.statIndex2 !== undefined) {
    statToProve2 = input.eventStats[input.statIndex2];
    statProof2 = eventTree.proofFor(input.statIndex2);
  }

  // Stage 2: the fixture's subtree of event roots (this event + siblings).
  const eventLeaves = [eventStatRoot, ...input.siblingEventRoots];
  const subTree = buildTree(eventLeaves);
  const eventStatsSubTreeRoot = subTree.root;
  const subTreeProof = subTree.proofFor(0);

  const summary: ScoresStatValidation["summary"] = {
    fixtureId: input.fixtureId,
    updateStats: {
      updateCount: input.updateCount,
      minTimestamp: input.minTimestamp,
      maxTimestamp: input.maxTimestamp,
    },
    eventStatsSubTreeRoot,
  };

  // Stage 3: the daily batch tree of fixture summaries.
  const summaryLeaf = hashSummary(summary);
  const mainLeaves = [summaryLeaf, ...input.siblingSummaryLeaves];
  const mainTree = buildTree(mainLeaves);
  const mainRoot = mainTree.root;
  const mainTreeProof = mainTree.proofFor(0);

  const validation: ScoresStatValidation = {
    ts: input.ts,
    statToProve,
    eventStatRoot,
    summary,
    statProof,
    subTreeProof,
    mainTreeProof,
    statToProve2,
    statProof2,
  };

  return { validation, mainRoot };
}
