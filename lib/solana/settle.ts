// Server-side Solana settlement: build validateStat ix data from a TxLINE proof
// and CPI settle_market via the deployed final_whistle_markets program.
//
// Dual-rail honesty: LMSR trading stays on the mock ledger; this path proves
// trustless escrow unlock with a real Txoracle CPI when SETTLEMENT_MODE=on_chain
// and SOLANA_KEEPER_SECRET is configured.

import { createHash } from "crypto";
import * as anchor from "@coral-xyz/anchor";
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  SYSVAR_RENT_PUBKEY,
} from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { getConfig } from "../config";
import type { Outcome, Predicate, ScoresStatValidation } from "../types";

import fwmIdl from "./idl/final_whistle_markets.json";
import oracleIdl from "./idl/txoracle.devnet.json";

export interface OnChainSettleInput {
  /** App market id — hashed into a deterministic on-chain u64. */
  marketId: string;
  /** Outcome index into the market's outcomes array (0-based). */
  winningOutcomeIndex: number;
  numOutcomes: number;
  validation: ScoresStatValidation;
  fixtureId: string;
  predicate: Predicate;
  outcomes: Outcome[];
  /**
   * Optional lock_time (unix seconds) used only when initializing a missing
   * legacy market PDA. Ignored when `requirePreProvisioned` is true.
   */
  lockTime?: number;
  /**
   * When true, never call initializeMarket — fail if the market PDA is missing.
   * Prefer this after kickoff / for VerifiedMarket-style flows.
   */
  requirePreProvisioned?: boolean;
}

export interface VerifiedOutcomeRule {
  statKeyA: number;
  statKeyB: number;
  requiredPeriod: number;
  op: number;
  comparison: number;
  threshold: anchor.BN;
}

const EMPTY_RULE: VerifiedOutcomeRule = {
  statKeyA: 1,
  statKeyB: 0,
  requiredPeriod: 100,
  op: 0,
  comparison: 2,
  threshold: new anchor.BN(0),
};

function baseStatKey(key: number): number {
  return key % 1000;
}

/** Convert application predicates into immutable Txoracle-compatible outcome rules. */
export function verifiedOutcomeRules(predicate: Predicate, outcomes: Outcome[]): VerifiedOutcomeRule[] | null {
  if (predicate.type === "both_teams_to_score" || predicate.type === "first_to_score") return null;
  const statKeyA = baseStatKey(predicate.statRefs[0] ?? 0);
  const statKeyB = baseStatKey(predicate.statRefs[1] ?? 0);
  if (!statKeyA) return null;
  const rule = (comparison: number, threshold: number): VerifiedOutcomeRule => ({
    statKeyA,
    statKeyB: predicate.combinator === "single" ? 0 : statKeyB,
    requiredPeriod: 100,
    op: predicate.combinator === "single" ? 0 : predicate.combinator === "subtract" ? 2 : 1,
    comparison,
    threshold: new anchor.BN(threshold),
  });
  const rules = outcomes.map((outcome): VerifiedOutcomeRule | null => {
    if (predicate.type === "match_result") {
      if (outcome.id === "home") return rule(0, 0);
      if (outcome.id === "draw") return rule(2, 0);
      return rule(1, 0);
    }
    const yes = outcome.id === "yes";
    if (predicate.comparison === ">") return rule(yes ? 0 : 1, yes ? Math.floor(predicate.threshold) : Math.floor(predicate.threshold) + 1);
    if (predicate.comparison === ">=") return rule(yes ? 0 : 1, yes ? Math.ceil(predicate.threshold) - 1 : Math.ceil(predicate.threshold));
    if (predicate.comparison === "==") return rule(2, predicate.threshold);
    return null;
  });
  if (rules.some((candidate) => candidate === null) || rules.length > 3) return null;
  const complete = rules as VerifiedOutcomeRule[];
  while (complete.length < 3) complete.push(EMPTY_RULE);
  return complete;
}

export interface OnChainSettleResult {
  ok: boolean;
  settlementTx?: string;
  marketPda?: string;
  explorerUrl?: string;
  error?: string;
  skipped?: boolean;
}

function toBytes(h: unknown): number[] {
  if (Array.isArray(h)) return h.map(Number);
  return Array.from(Buffer.from(String(h), "hex"));
}

function nodes(arr: unknown): { hash: number[]; isRightSibling: boolean }[] {
  return ((arr as any[]) ?? []).map((n: any) => ({
    hash: toBytes(n.hash),
    isRightSibling: !!n.isRightSibling,
  }));
}

function parseKeeperSecret(raw: string): Keypair | null {
  if (!raw) return null;
  try {
    const trimmed = raw.trim();
    if (trimmed.startsWith("[")) {
      return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(trimmed)));
    }
    // base58 — use web3 decode via bs58 if available; fallback reject
    // Prefer JSON byte array for server env.
    return null;
  } catch {
    return null;
  }
}

/**
 * Deterministic u64 market id from app marketId string.
 * First 8 bytes of SHA-256("fwm:" + marketId) interpreted as little-endian u64.
 */
export function onChainMarketId(appMarketId: string): anchor.BN {
  const digest = createHash("sha256").update(`fwm:${appMarketId}`).digest();
  return new anchor.BN(digest.subarray(0, 8), "le");
}

export function explorerTx(sig: string, cluster: string): string {
  const c = cluster === "mainnet-beta" ? "" : `?cluster=${cluster}`;
  return `https://explorer.solana.com/tx/${sig}${c}`;
}

/**
 * Submit trustless settle_market. Initializes the on-chain market PDA if needed
 * (unless `requirePreProvisioned`), then CPIs into Txoracle validate_stat.
 *
 * The CPI proves the TxLINE Merkle proof is authentic. `winningOutcomeIndex` is
 * still declared by the off-chain predicate resolve() — documented dual-rail
 * for the legacy Market path. Prefer VerifiedMarket for outcome-bound settlement.
 */
export async function submitTrustlessSettle(
  input: OnChainSettleInput,
): Promise<OnChainSettleResult> {
  const cfg = getConfig();
  if (cfg.settlementMode !== "on_chain") {
    return { ok: false, skipped: true, error: "SETTLEMENT_MODE is not on_chain" };
  }
  if (input.validation.statToProve == null) {
    return { ok: false, error: "Proof missing statToProve" };
  }

  const keeper = parseKeeperSecret(cfg.solanaKeeperSecret);
  if (!keeper) {
    return {
      ok: false,
      skipped: true,
      error: "SOLANA_KEEPER_SECRET not set (JSON byte-array secret key)",
    };
  }
  if (!cfg.mockUsdcMint) {
    return { ok: false, skipped: true, error: "NEXT_PUBLIC_MOCK_USDC_MINT not set" };
  }

  try {
    const connection = new Connection(cfg.solanaRpc, "confirmed");
    const wallet = new anchor.Wallet(keeper);
    const provider = new anchor.AnchorProvider(connection, wallet, {
      commitment: "confirmed",
      preflightCommitment: "confirmed",
    });

    const fwm = new anchor.Program(fwmIdl as anchor.Idl, provider);
    const txoracle = new anchor.Program(oracleIdl as anchor.Idl, provider);
    const TXORACLE = new PublicKey(cfg.txoracleProgramId);
    const MINT = new PublicKey(cfg.mockUsdcMint);

    const proof = input.validation;
    const stat = proof.statToProve;
    const marketId = onChainMarketId(input.marketId);
    const idBuf = marketId.toArrayLike(Buffer, "le", 8);
    const [market] = PublicKey.findProgramAddressSync(
      [Buffer.from("market"), idBuf],
      fwm.programId,
    );
    const [vault] = PublicKey.findProgramAddressSync(
      [Buffer.from("vault"), market.toBuffer()],
      fwm.programId,
    );

    const existing = await connection.getAccountInfo(market);
    if (!existing) {
      if (input.requirePreProvisioned) {
        return {
          ok: false,
          marketPda: market.toBase58(),
          error: "Market PDA missing — requirePreProvisioned is set; initialize before kickoff",
        };
      }
      const lockUnix =
        input.lockTime != null
          ? Math.floor(input.lockTime)
          : Math.floor(Date.now() / 1000) - 60;
      const lockTime = new anchor.BN(lockUnix);
      await (fwm.methods as any)
        .initializeMarket(marketId, lockTime, input.numOutcomes)
        .accountsPartial({
          authority: keeper.publicKey,
          market,
          mint: MINT,
          vault,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
          rent: SYSVAR_RENT_PUBKEY,
        })
        .rpc();
    }

    const tsSec = proof.ts > 10_000_000_000 ? Math.floor(proof.ts / 1000) : proof.ts;
    const dayBuf = Buffer.alloc(2);
    dayBuf.writeUInt16LE(Math.floor(tsSec / 86400));
    const [rootsPda] = PublicKey.findProgramAddressSync(
      [Buffer.from("daily_scores_roots"), dayBuf],
      TXORACLE,
    );

    // Prove the exact stat value from TxLINE (equalTo) — authenticates the feed.
    const validateIx = await (txoracle.methods as any)
      .validateStat(
        new anchor.BN(proof.ts),
        {
          fixtureId: new anchor.BN(proof.summary.fixtureId),
          updateStats: {
            updateCount: proof.summary.updateStats.updateCount,
            minTimestamp: new anchor.BN(proof.summary.updateStats.minTimestamp),
            maxTimestamp: new anchor.BN(proof.summary.updateStats.maxTimestamp),
          },
          eventsSubTreeRoot: toBytes(proof.summary.eventStatsSubTreeRoot),
        },
        nodes(proof.subTreeProof),
        nodes(proof.mainTreeProof),
        {
          threshold: stat.value,
          comparison: { equalTo: {} },
        },
        {
          statToProve: { key: stat.key, value: stat.value, period: stat.period },
          eventStatRoot: toBytes(proof.eventStatRoot),
          statProof: nodes(proof.statProof),
        },
        null,
        null,
      )
      .accounts({ dailyScoresMerkleRoots: rootsPda })
      .instruction();

    const sigSettle: string = await (fwm.methods as any)
      .settleMarket(input.winningOutcomeIndex, validateIx.data)
      .accountsPartial({
        keeper: keeper.publicKey,
        market,
        txoracleProgram: TXORACLE,
      })
      .remainingAccounts(validateIx.keys)
      .rpc();

    return {
      ok: true,
      settlementTx: sigSettle,
      marketPda: market.toBase58(),
      explorerUrl: explorerTx(sigSettle, cfg.solanaCluster),
    };
  } catch (e: any) {
    const msg = e?.message ?? String(e);
    // Already settled is success-ish for idempotent retries.
    if (/AlreadySettled|already settled/i.test(msg)) {
      return { ok: true, error: "already settled on-chain", skipped: false };
    }
    return { ok: false, error: msg };
  }
}

/**
 * Outcome-bound settlement for the versioned VerifiedMarket account. The
 * keeper supplies proof values and paths; the immutable account rules supply
 * stat keys, period, comparison, expression, and threshold.
 */
export async function submitVerifiedSettle(input: OnChainSettleInput): Promise<OnChainSettleResult> {
  const cfg = getConfig();
  if (cfg.settlementMode !== "on_chain") {
    return { ok: false, skipped: true, error: "SETTLEMENT_MODE is not on_chain" };
  }
  const keeper = parseKeeperSecret(cfg.solanaKeeperSecret);
  if (!keeper) return { ok: false, skipped: true, error: "SOLANA_KEEPER_SECRET not set (JSON byte-array secret key)" };
  if (!cfg.mockUsdcMint) return { ok: false, skipped: true, error: "NEXT_PUBLIC_MOCK_USDC_MINT not set" };
  const rules = verifiedOutcomeRules(input.predicate, input.outcomes);
  if (!rules) {
    return { ok: false, skipped: true, error: `${input.predicate.type} remains application-settled until a compatible outcome rule exists` };
  }
  const proof = input.validation;
  if (!proof.statToProve) return { ok: false, error: "Proof missing statToProve" };

  try {
    const connection = new Connection(cfg.solanaRpc, "confirmed");
    const provider = new anchor.AnchorProvider(connection, new anchor.Wallet(keeper), {
      commitment: "confirmed",
      preflightCommitment: "confirmed",
    });
    const fwm = new anchor.Program(fwmIdl as anchor.Idl, provider);
    const txoracle = new PublicKey(cfg.txoracleProgramId);
    const mint = new PublicKey(cfg.mockUsdcMint);
    const marketId = onChainMarketId(input.marketId);
    const idBuf = marketId.toArrayLike(Buffer, "le", 8);
    const [market] = PublicKey.findProgramAddressSync([Buffer.from("verified_market"), idBuf], fwm.programId);
    const [vault] = PublicKey.findProgramAddressSync([Buffer.from("vault"), market.toBuffer()], fwm.programId);
    const existing = await connection.getAccountInfo(market);
    if (!existing) {
      if (input.requirePreProvisioned) {
        return { ok: false, marketPda: market.toBase58(), error: "VerifiedMarket PDA missing — provision immutable rules before kickoff" };
      }
      await (fwm.methods as any)
        .initializeVerifiedMarket(
          marketId,
          new anchor.BN(input.fixtureId),
          new anchor.BN(Math.floor(input.lockTime ?? Date.now() / 1000)),
          input.numOutcomes,
          rules,
        )
        .accountsPartial({
          authority: keeper.publicKey,
          market,
          mint,
          vault,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
          rent: SYSVAR_RENT_PUBKEY,
        })
        .rpc();
    }

    const tsSec = proof.ts > 10_000_000_000 ? Math.floor(proof.ts / 1000) : proof.ts;
    const dayBuf = Buffer.alloc(2);
    dayBuf.writeUInt16LE(Math.floor(tsSec / 86400));
    const [rootsPda] = PublicKey.findProgramAddressSync([Buffer.from("daily_scores_roots"), dayBuf], txoracle);
    const term = (value: number, eventRoot: unknown, statProof: unknown) => ({
      value,
      eventStatRoot: toBytes(eventRoot),
      statProof: nodes(statProof),
    });
    const payload = {
      ts: new anchor.BN(proof.ts),
      fixtureSummary: {
        fixtureId: new anchor.BN(proof.summary.fixtureId),
        updateStats: {
          updateCount: proof.summary.updateStats.updateCount,
          minTimestamp: new anchor.BN(proof.summary.updateStats.minTimestamp),
          maxTimestamp: new anchor.BN(proof.summary.updateStats.maxTimestamp),
        },
        eventsSubTreeRoot: toBytes(proof.summary.eventStatsSubTreeRoot),
      },
      fixtureProof: nodes(proof.subTreeProof),
      mainTreeProof: nodes(proof.mainTreeProof),
      statA: term(proof.statToProve.value, proof.eventStatRoot, proof.statProof),
      statB: proof.statToProve2
        ? term(proof.statToProve2.value, proof.eventStatRoot, proof.statProof2)
        : null,
    };
    const signature: string = await (fwm.methods as any)
      .settleVerifiedMarket(input.winningOutcomeIndex, payload)
      .accountsPartial({ keeper: keeper.publicKey, market, txoracleProgram: txoracle })
      .remainingAccounts([{ pubkey: rootsPda, isSigner: false, isWritable: false }])
      .rpc();
    return {
      ok: true,
      settlementTx: signature,
      marketPda: market.toBase58(),
      explorerUrl: explorerTx(signature, cfg.solanaCluster),
    };
  } catch (error: any) {
    return { ok: false, error: error?.message ?? String(error) };
  }
}

/** Whether the server can attempt an on-chain settle right now. */
export function canAttemptOnChainSettle(): { ready: boolean; reason?: string } {
  const cfg = getConfig();
  if (cfg.settlementMode !== "on_chain") {
    return { ready: false, reason: "SETTLEMENT_MODE=off_chain" };
  }
  if (!parseKeeperSecret(cfg.solanaKeeperSecret)) {
    return { ready: false, reason: "SOLANA_KEEPER_SECRET missing" };
  }
  if (!cfg.mockUsdcMint) {
    return { ready: false, reason: "NEXT_PUBLIC_MOCK_USDC_MINT missing" };
  }
  return { ready: true };
}
