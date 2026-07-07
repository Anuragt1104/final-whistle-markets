/* eslint-disable no-console */
// THE TRUSTLESS PATH, FOR REAL: fetch a real TxLINE score proof over REST and
// execute Txoracle `validate_stat` ON-CHAIN (devnet) against the anchored
// daily-roots PDA — proving the REST proof → CPI-args mapping end to end.
//
//   PDA: ["daily_scores_roots", epochDay(u16 LE)]  (confirmed on devnet)
//
// Run: cd program && npx tsx scripts/devnet-validate.ts

import * as anchor from "@coral-xyz/anchor";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";

const RPC = "https://api.devnet.solana.com";
const TXORACLE = new PublicKey("6pW64gN1s2uqjHkn1unFeEjAwJkPGHoppGvS715wyP2J");
const BASE = "https://txline.txodds.com";
const TOKEN = process.env.TXLINE_API_TOKEN ?? "";
const EXPLORER = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;

async function jwt(): Promise<string> {
  const r = await fetch(`${BASE}/auth/guest/start`, { method: "POST" });
  return ((await r.json()) as any).token;
}
async function get(path: string, tok: string): Promise<any> {
  const r = await fetch(`${BASE}${path}`, {
    headers: { Authorization: `Bearer ${tok}`, "X-Api-Token": TOKEN },
  });
  if (!r.ok) throw new Error(`${path} -> ${r.status}`);
  return r.json();
}

const toBytes = (h: any): number[] =>
  Array.isArray(h) ? h : Array.from(Buffer.from(String(h), "hex"));
const nodes = (arr: any[]): { hash: number[]; isRightSibling: boolean }[] =>
  (arr ?? []).map((n) => ({ hash: toBytes(n.hash), isRightSibling: !!n.isRightSibling }));

async function main() {
  if (!TOKEN) throw new Error("Set TXLINE_API_TOKEN");
  const tok = await jwt();

  // 1) Pick recent finished World Cup fixtures (their day's root PDA must exist).
  const nowSec = Math.floor(Date.now() / 1000);
  const epochDayNow = Math.floor(nowSec / 86400);
  const fixtures: any[] = await get(
    `/api/fixtures/snapshot?competitionId=72&startEpochDay=${epochDayNow - 6}`,
    tok,
  );
  const candidates = fixtures
    .map((f) => ({ id: f.FixtureId as number, t: Math.floor(f.StartTime / 1000), name: `${f.Participant1} v ${f.Participant2}` }))
    .filter((f) => nowSec - f.t > 4 * 3600 && nowSec - f.t < 5 * 86400)
    .sort((a, b) => b.t - a.t);
  if (!candidates.length) throw new Error("no recent finished fixtures in window");

  const connection = new Connection(RPC, "confirmed");
  const secret = JSON.parse(readFileSync(`${homedir()}/.config/solana/id.json`, "utf8"));
  const payer = Keypair.fromSecretKey(Uint8Array.from(secret));
  const provider = new anchor.AnchorProvider(connection, new anchor.Wallet(payer), { commitment: "confirmed" });
  const idl = JSON.parse(readFileSync(new URL("../idl/txoracle.devnet.json", import.meta.url), "utf8"));
  const txoracle = new anchor.Program(idl, provider);

  for (const cand of candidates.slice(0, 4)) {
    try {
      console.log(`\n── ${cand.name} (fixture ${cand.id}) ──`);
      // 2) Latest seq + the real proof for full-time home goals (statKey 1).
      const snap: any[] = await get(`/api/scores/snapshot/${cand.id}`, tok);
      const seq = Math.max(...snap.map((e) => Number(e.Seq) || 0));
      const proof: any = await get(`/api/scores/stat-validation?fixtureId=${cand.id}&seq=${seq}&statKey=1`, tok);
      const stat = proof.statToProve;
      console.log("proof ts:", proof.ts, "| stat:", JSON.stringify(stat), "| mainTreeProof:", (proof.mainTreeProof ?? []).length, "nodes");

      // 3) Roots PDA for the proof's day (ts is ms).
      const tsSec = proof.ts > 10_000_000_000 ? Math.floor(proof.ts / 1000) : proof.ts;
      const day = Math.floor(tsSec / 86400);
      const dayBuf = Buffer.alloc(2);
      dayBuf.writeUInt16LE(day);
      const [rootsPda] = PublicKey.findProgramAddressSync([Buffer.from("daily_scores_roots"), dayBuf], TXORACLE);
      const info = await connection.getAccountInfo(rootsPda);
      console.log("roots PDA:", rootsPda.toBase58(), info ? `(exists, ${info.data.length}B, day ${day})` : "(MISSING)");
      if (!info) continue;

      // 4) Args per the on-chain IDL. Predicate: home_goals > value-1 (always true).
      const args = {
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
        predicate: { threshold: stat.value - 1, comparison: { greaterThan: {} } },
        statA: {
          statToProve: { key: stat.key, value: stat.value, period: stat.period },
          eventStatRoot: toBytes(proof.eventStatRoot),
          statProof: nodes(proof.statProof),
        },
        statB: null,
        op: null,
      };

      // 5) Execute validate_stat ON-CHAIN.
      const sig = await (txoracle.methods as any)
        .validateStat(
          args.ts, args.fixtureSummary, args.fixtureProof, args.mainTreeProof,
          args.predicate, args.statA, args.statB, args.op,
        )
        .accounts({ dailyScoresMerkleRoots: rootsPda })
        .rpc();
      console.log("✅ ON-CHAIN validate_stat SUCCEEDED:", EXPLORER(sig));
      console.log(JSON.stringify({ fixture: cand.id, name: cand.name, statKey: stat.key, value: stat.value, tx: sig, rootsPda: rootsPda.toBase58() }));
      return;
    } catch (e: any) {
      console.log("✗ attempt failed:", e?.message ?? e);
      if (e?.logs) console.log(e.logs.slice(-6).join("\n"));
    }
  }
  throw new Error("all candidates failed");
}

main().catch((e) => {
  console.error("FAILED:", e?.message ?? e);
  process.exit(1);
});
