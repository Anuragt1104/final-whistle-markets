/* eslint-disable no-console */
// FULL TRUSTLESS SETTLEMENT ON DEVNET — the track's core ask, end to end:
//
//   initialize_market → deposit (real mock-USDC escrow) →
//   settle_market signed by a NON-AUTHORITY keeper, gated by a CPI into
//   TxLINE Txoracle validate_stat with a REAL match proof → claim.
//
// Includes the check gate negative test: a TAMPERED stat value must make the
// CPI fail and the settlement revert; the genuine proof must settle.
//
// Run: cd program && TXLINE_API_TOKEN=… npx tsx scripts/devnet-trustless.ts

import * as anchor from "@coral-xyz/anchor";
import { getOrCreateAssociatedTokenAccount, getAccount, mintTo, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { Connection, Keypair, PublicKey, SystemProgram, SYSVAR_RENT_PUBKEY, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";

const RPC = "https://api.devnet.solana.com";
const TXORACLE = new PublicKey("6pW64gN1s2uqjHkn1unFeEjAwJkPGHoppGvS715wyP2J");
const MINT = new PublicKey("DT1pBp2vregQ7BADTHMqaED1J3wSaEfQHMUVtcu6CkNb");
const BASE = "https://txline.txodds.com";
const TOKEN = process.env.TXLINE_API_TOKEN ?? "";
const EXPLORER = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;

const toBytes = (h: any): number[] => (Array.isArray(h) ? h : Array.from(Buffer.from(String(h), "hex")));
const nodes = (arr: any[]) => (arr ?? []).map((n: any) => ({ hash: toBytes(n.hash), isRightSibling: !!n.isRightSibling }));

async function jwt(): Promise<string> {
  const r = await fetch(`${BASE}/auth/guest/start`, { method: "POST" });
  return ((await r.json()) as any).token;
}
async function get(path: string, tok: string): Promise<any> {
  const r = await fetch(`${BASE}${path}`, { headers: { Authorization: `Bearer ${tok}`, "X-Api-Token": TOKEN } });
  if (!r.ok) throw new Error(`${path} -> ${r.status}`);
  return r.json();
}

async function main() {
  if (!TOKEN) throw new Error("Set TXLINE_API_TOKEN");
  const tok = await jwt();
  const connection = new Connection(RPC, "confirmed");
  const secret = JSON.parse(readFileSync(`${homedir()}/.config/solana/id.json`, "utf8"));
  const payer = Keypair.fromSecretKey(Uint8Array.from(secret));
  const provider = new anchor.AnchorProvider(connection, new anchor.Wallet(payer), { commitment: "confirmed" });
  anchor.setProvider(provider);

  const fwmIdl = JSON.parse(readFileSync(new URL("../idl/final_whistle_markets.json", import.meta.url), "utf8"));
  const oracleIdl = JSON.parse(readFileSync(new URL("../idl/txoracle.devnet.json", import.meta.url), "utf8"));
  const fwm = new anchor.Program(fwmIdl, provider);
  const txoracle = new anchor.Program(oracleIdl, provider);

  // ── 1) A real, recent finished fixture + its real proof ────────────────────
  const nowSec = Math.floor(Date.now() / 1000);
  const fixtures: any[] = await get(`/api/fixtures/snapshot?competitionId=72&startEpochDay=${Math.floor(nowSec / 86400) - 6}`, tok);
  const cand = fixtures
    .map((f) => ({ id: f.FixtureId as number, t: Math.floor(f.StartTime / 1000), name: `${f.Participant1} v ${f.Participant2}` }))
    .filter((f) => nowSec - f.t > 4 * 3600 && nowSec - f.t < 5 * 86400)
    .sort((a, b) => b.t - a.t)[0];
  const snap: any[] = await get(`/api/scores/snapshot/${cand.id}`, tok);
  const seq = Math.max(...snap.map((e) => Number(e.Seq) || 0));
  const proof: any = await get(`/api/scores/stat-validation?fixtureId=${cand.id}&seq=${seq}&statKey=1`, tok);
  const stat = proof.statToProve;
  console.log(`fixture: ${cand.name} (${cand.id}) — full-time home goals = ${stat.value}`);

  const tsSec = proof.ts > 10_000_000_000 ? Math.floor(proof.ts / 1000) : proof.ts;
  const dayBuf = Buffer.alloc(2);
  dayBuf.writeUInt16LE(Math.floor(tsSec / 86400));
  const [rootsPda] = PublicKey.findProgramAddressSync([Buffer.from("daily_scores_roots"), dayBuf], TXORACLE);

  const buildValidateIx = async (value: number) =>
    (txoracle.methods as any)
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
        { threshold: value - 1, comparison: { greaterThan: {} } }, // home_goals > value-1
        { statToProve: { key: stat.key, value, period: stat.period }, eventStatRoot: toBytes(proof.eventStatRoot), statProof: nodes(proof.statProof) },
        null,
        null,
      )
      .accounts({ dailyScoresMerkleRoots: rootsPda })
      .instruction();

  // ── 2) Market lifecycle: init + deposit ─────────────────────────────────────
  const marketId = new anchor.BN(Date.now());
  const idBuf = marketId.toArrayLike(Buffer, "le", 8);
  const [market] = PublicKey.findProgramAddressSync([Buffer.from("market"), idBuf], fwm.programId);
  const [vault] = PublicKey.findProgramAddressSync([Buffer.from("vault"), market.toBuffer()], fwm.programId);
  const [position] = PublicKey.findProgramAddressSync([Buffer.from("position"), market.toBuffer(), payer.publicKey.toBuffer()], fwm.programId);

  const lockTime = new anchor.BN(Math.floor(Date.now() / 1000) + 5);
  const sigInit = await (fwm.methods as any)
    .initializeMarket(marketId, lockTime, 2)
    .accountsPartial({ authority: payer.publicKey, market, mint: MINT, vault, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId, rent: SYSVAR_RENT_PUBKEY })
    .rpc();
  console.log("1) initialize_market:", EXPLORER(sigInit));

  const ata = await getOrCreateAssociatedTokenAccount(connection, payer, MINT, payer.publicKey);
  if (Number((await getAccount(connection, ata.address)).amount) < 100_000_000) {
    await mintTo(connection, payer, MINT, ata.address, payer, 500_000_000);
  }
  const sigDep = await (fwm.methods as any)
    .deposit(0, new anchor.BN(100_000_000))
    .accountsPartial({ user: payer.publicKey, market, position, userToken: ata.address, vault, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId })
    .rpc();
  console.log("2) deposit 100 mUSDC:", EXPLORER(sigDep));

  // ── 3) A PERMISSIONLESS keeper (not the authority) settles via the CPI ─────
  const keeper = Keypair.generate();
  const fund = SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: keeper.publicKey, lamports: 0.01 * LAMPORTS_PER_SOL });
  await provider.sendAndConfirm(new anchor.web3.Transaction().add(fund), []);
  console.log("   keeper (non-authority):", keeper.publicKey.toBase58());
  await new Promise((r) => setTimeout(r, 6000)); // pass lock time

  // 3a) CHECK GATE — tampered stat value must revert the settlement.
  const badIx = await buildValidateIx(stat.value + 3);
  let tamperRejected = false;
  try {
    await (fwm.methods as any)
      .settleMarket(0, badIx.data)
      .accountsPartial({ keeper: keeper.publicKey, market, txoracleProgram: TXORACLE })
      .remainingAccounts(badIx.keys)
      .signers([keeper])
      .rpc();
  } catch (e: any) {
    tamperRejected = true;
    console.log("3a) ✅ TAMPERED proof (value+3) REVERTED settlement — check gate holds");
  }
  if (!tamperRejected) throw new Error("tampered proof was accepted — check gate FAILED");

  // 3b) The genuine proof settles the market trustlessly.
  const goodIx = await buildValidateIx(stat.value);
  const sigSettle = await (fwm.methods as any)
    .settleMarket(0, goodIx.data)
    .accountsPartial({ keeper: keeper.publicKey, market, txoracleProgram: TXORACLE })
    .remainingAccounts(goodIx.keys)
    .signers([keeper])
    .rpc();
  const m = await (fwm.account as any).market.fetch(market);
  console.log("3b) ✅ TRUSTLESS settle via validate_stat CPI:", EXPLORER(sigSettle));
  console.log(`    settled=${m.settled} winningOutcome=${m.winningOutcome} (keeper had no authority)`);

  // ── 4) Winner claims — funds released by the proof-gated settlement ───────
  const sigClaim = await (fwm.methods as any)
    .claim()
    .accountsPartial({ user: payer.publicKey, market, position, vault, userToken: ata.address, tokenProgram: TOKEN_PROGRAM_ID })
    .rpc();
  console.log("4) claim:", EXPLORER(sigClaim));

  console.log("\n🏁 FULL TRUSTLESS LIFECYCLE COMPLETE");
  console.log(JSON.stringify({ fixture: cand.id, name: cand.name, market: market.toBase58(), keeper: keeper.publicKey.toBase58(), tamperRejected, init: sigInit, deposit: sigDep, settle: sigSettle, claim: sigClaim }, null, 2));
}

main().catch((e) => {
  console.error("FAILED:", e?.message ?? e);
  if (e?.logs) console.error(e.logs.slice(-8).join("\n"));
  process.exit(1);
});
