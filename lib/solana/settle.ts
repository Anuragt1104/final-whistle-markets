// Server-side Solana settlement: build validateStat ix data from a TxLINE proof
// and CPI settle_market via the deployed final_whistle_markets program.
//
// Dual-rail honesty: LMSR trading stays on the mock ledger; this path proves
// trustless escrow unlock with a real Txoracle CPI when SETTLEMENT_MODE=on_chain
// and SOLANA_KEEPER_SECRET is configured.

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
import type { ScoresStatValidation } from "../types";

import fwmIdl from "./idl/final_whistle_markets.json";
import oracleIdl from "./idl/txoracle.devnet.json";

export interface OnChainSettleInput {
  /** App market id — hashed into a deterministic on-chain u64. */
  marketId: string;
  /** Outcome index into the market's outcomes array (0-based). */
  winningOutcomeIndex: number;
  numOutcomes: number;
  validation: ScoresStatValidation;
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

/** Deterministic u64 market id from app marketId string (fits BN). */
export function onChainMarketId(appMarketId: string): anchor.BN {
  let h = 0;
  for (let i = 0; i < appMarketId.length; i++) {
    h = (Math.imul(h, 31) + appMarketId.charCodeAt(i)) >>> 0;
  }
  // Mix with length so short ids don't collide trivially; keep in u32-ish range
  // then widen — Anchor market_id is u64.
  const lo = h;
  const hi = (appMarketId.length * 9973) >>> 0;
  // BN from two u32s
  return new anchor.BN(lo, 10).add(new anchor.BN(hi, 10).shln(32));
}

export function explorerTx(sig: string, cluster: string): string {
  const c = cluster === "mainnet-beta" ? "" : `?cluster=${cluster}`;
  return `https://explorer.solana.com/tx/${sig}${c}`;
}

/**
 * Submit trustless settle_market. Initializes the on-chain market PDA if needed
 * (authority = keeper), then CPIs into Txoracle validate_stat.
 *
 * The CPI proves the TxLINE Merkle proof is authentic. `winningOutcomeIndex` is
 * still declared by the off-chain predicate resolve() — documented dual-rail.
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

    // Initialize if missing (lock already in the past so settle can run).
    const existing = await connection.getAccountInfo(market);
    if (!existing) {
      const lockTime = new anchor.BN(Math.floor(Date.now() / 1000) - 60);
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

    // Prove the exact stat value from TxLINE (EqualTo) — authenticates the feed.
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
