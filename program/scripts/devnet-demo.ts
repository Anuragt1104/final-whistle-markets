/* eslint-disable no-console */
// Exercises the DEPLOYED final_whistle_markets program on devnet end-to-end:
//   initialize_market → deposit (real mock-USDC escrow) → settle_market → claim.
// Uses the authority-fallback settlement path (empty proof data); the trustless
// validateStat CPI path is documented in TECHNICAL.md. Prints real tx signatures.
//
// Run: cd program && npx tsx scripts/devnet-demo.ts

import * as anchor from "@coral-xyz/anchor";
import { getOrCreateAssociatedTokenAccount, getAccount, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { Connection, Keypair, PublicKey, SystemProgram, SYSVAR_RENT_PUBKEY } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";

const RPC = "https://api.devnet.solana.com";
const MINT = new PublicKey("DT1pBp2vregQ7BADTHMqaED1J3wSaEfQHMUVtcu6CkNb");
const TXORACLE = new PublicKey("6pW64gN1s2uqjHkn1unFeEjAwJkPGHoppGvS715wyP2J");
const EXPLORER = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;

async function main() {
  const idl = JSON.parse(readFileSync(new URL("../idl/final_whistle_markets.json", import.meta.url), "utf8"));
  const secret = JSON.parse(readFileSync(`${homedir()}/.config/solana/id.json`, "utf8"));
  const keypair = Keypair.fromSecretKey(Uint8Array.from(secret));
  const connection = new Connection(RPC, "confirmed");
  const wallet = new anchor.Wallet(keypair);
  const provider = new anchor.AnchorProvider(connection, wallet, { commitment: "confirmed" });
  const program = new anchor.Program(idl, provider);

  const me = keypair.publicKey;
  const marketId = new anchor.BN(Date.now()); // unique per run
  const idBuf = marketId.toArrayLike(Buffer, "le", 8);
  const [market] = PublicKey.findProgramAddressSync([Buffer.from("market"), idBuf], program.programId);
  const [vault] = PublicKey.findProgramAddressSync([Buffer.from("vault"), market.toBuffer()], program.programId);
  const [position] = PublicKey.findProgramAddressSync(
    [Buffer.from("position"), market.toBuffer(), me.toBuffer()],
    program.programId,
  );

  console.log("deployer:", me.toBase58());
  console.log("market PDA:", market.toBase58());
  console.log("marketId:", marketId.toString());

  const lockTime = new anchor.BN(Math.floor(Date.now() / 1000) + 6);

  const sigInit = await program.methods
    .initializeMarket(marketId, lockTime, 2)
    .accountsPartial({
      authority: me, market, mint: MINT, vault,
      tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId, rent: SYSVAR_RENT_PUBKEY,
    })
    .rpc();
  console.log("\n1) initialize_market:", EXPLORER(sigInit));

  const ata = await getOrCreateAssociatedTokenAccount(connection, keypair, MINT, me);
  const amount = new anchor.BN(100_000_000); // 100 mUSDC (6 dp)
  const sigDep = await program.methods
    .deposit(0, amount)
    .accountsPartial({
      user: me, market, position, userToken: ata.address, vault,
      tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
    })
    .rpc();
  const vaultBal = await getAccount(connection, vault);
  console.log("2) deposit 100 mUSDC:", EXPLORER(sigDep), `\n   vault escrow now: ${Number(vaultBal.amount) / 1e6} mUSDC`);

  console.log("   waiting past lock time…");
  await new Promise((r) => setTimeout(r, 8000));

  const sigSettle = await program.methods
    .settleMarket(0, Buffer.alloc(0)) // empty proof data => authority-path settle
    .accountsPartial({ keeper: me, market, txoracleProgram: TXORACLE })
    .rpc();
  const m = await (program.account as any).market.fetch(market);
  console.log("3) settle_market:", EXPLORER(sigSettle), `\n   settled=${m.settled} winningOutcome=${m.winningOutcome}`);

  const sigClaim = await program.methods
    .claim()
    .accountsPartial({ user: me, market, position, vault, userToken: ata.address, tokenProgram: TOKEN_PROGRAM_ID })
    .rpc();
  console.log("4) claim:", EXPLORER(sigClaim));

  console.log("\n✅ On-chain settlement lifecycle complete on devnet.");
  console.log(JSON.stringify({ market: market.toBase58(), initialize: sigInit, deposit: sigDep, settle: sigSettle, claim: sigClaim }, null, 2));
}

main().catch((e) => {
  console.error("FAILED:", e?.message ?? e);
  if (e?.logs) console.error(e.logs.join("\n"));
  process.exit(1);
});
