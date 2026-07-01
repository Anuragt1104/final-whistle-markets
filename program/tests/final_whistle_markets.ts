// Lifecycle test for the Final Whistle Markets settlement program.
//   init market → two users deposit on opposing outcomes → settle (authority
//   fallback) → winner claims pro-rata → loser cannot claim.
//
// Run: `cd program && yarn install && anchor test`
// (anchor spins up a local validator; the deposit→settle window uses a short
// real-time lock so the settle-after-lock guard is exercised.)

import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import {
  createMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
  getAccount,
} from "@solana/spl-token";
import { Keypair, PublicKey, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { assert } from "chai";
import { FinalWhistleMarkets } from "../target/types/final_whistle_markets";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("final_whistle_markets", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const program = anchor.workspace.FinalWhistleMarkets as Program<FinalWhistleMarkets>;
  const authority = (provider.wallet as anchor.Wallet).payer;

  const marketId = new anchor.BN(17588227);
  const NUM_OUTCOMES = 3;

  let mint: PublicKey;
  let marketPda: PublicKey;
  let vaultPda: PublicKey;

  const userA = Keypair.generate(); // backs outcome 0 (winner)
  const userB = Keypair.generate(); // backs outcome 1 (loser)

  const idBuf = marketId.toArrayLike(Buffer, "le", 8);

  before(async () => {
    [marketPda] = PublicKey.findProgramAddressSync([Buffer.from("market"), idBuf], program.programId);
    [vaultPda] = PublicKey.findProgramAddressSync([Buffer.from("vault"), marketPda.toBuffer()], program.programId);

    for (const u of [userA, userB]) {
      const sig = await provider.connection.requestAirdrop(u.publicKey, 2 * LAMPORTS_PER_SOL);
      await provider.connection.confirmTransaction(sig);
    }
    mint = await createMint(provider.connection, authority, authority.publicKey, null, 6);
  });

  it("initializes, deposits, settles and pays out the winner", async () => {
    // lock 4s in the future so deposits are allowed now and settle works after.
    const lockTime = new anchor.BN(Math.floor(Date.now() / 1000) + 4);
    await program.methods
      .initializeMarket(marketId, lockTime, NUM_OUTCOMES)
      .accounts({ authority: authority.publicKey, mint })
      .rpc();

    // Fund users and deposit on opposing outcomes.
    const deposits: Record<string, number> = {};
    for (const [u, outcome, amount] of [
      [userA, 0, 100_000_000],
      [userB, 1, 300_000_000],
    ] as const) {
      const ata = await getOrCreateAssociatedTokenAccount(provider.connection, u, mint, u.publicKey);
      await mintTo(provider.connection, authority, mint, ata.address, authority, amount);
      const [positionPda] = PublicKey.findProgramAddressSync(
        [Buffer.from("position"), marketPda.toBuffer(), u.publicKey.toBuffer()],
        program.programId,
      );
      await program.methods
        .deposit(outcome, new anchor.BN(amount))
        .accounts({ user: u.publicKey, market: marketPda, position: positionPda, userToken: ata.address, vault: vaultPda })
        .signers([u])
        .rpc();
      deposits[u.publicKey.toBase58()] = amount;
    }

    const vaultAfter = await getAccount(provider.connection, vaultPda);
    assert.equal(Number(vaultAfter.amount), 400_000_000, "vault holds total pool");

    // Wait past lock, then settle outcome 0 via authority fallback (empty proof data).
    await sleep(5000);
    await program.methods
      .settleMarket(0, Buffer.from([]))
      .accounts({ keeper: authority.publicKey, market: marketPda, txoracleProgram: program.programId })
      .rpc();

    const market = await program.account.market.fetch(marketPda);
    assert.isTrue(market.settled, "market settled");
    assert.equal(market.winningOutcome, 0, "outcome 0 won");

    // Winner (A) claims the whole 400 pool (sole winner).
    const ataA = await getOrCreateAssociatedTokenAccount(provider.connection, userA, mint, userA.publicKey);
    const [posA] = PublicKey.findProgramAddressSync(
      [Buffer.from("position"), marketPda.toBuffer(), userA.publicKey.toBuffer()],
      program.programId,
    );
    await program.methods
      .claim()
      .accounts({ user: userA.publicKey, market: marketPda, position: posA, vault: vaultPda, userToken: ataA.address })
      .signers([userA])
      .rpc();
    const ataAafter = await getAccount(provider.connection, ataA.address);
    assert.equal(Number(ataAafter.amount), 400_000_000, "winner receives the full pool");

    // Loser (B) cannot claim.
    const ataB = await getOrCreateAssociatedTokenAccount(provider.connection, userB, mint, userB.publicKey);
    const [posB] = PublicKey.findProgramAddressSync(
      [Buffer.from("position"), marketPda.toBuffer(), userB.publicKey.toBuffer()],
      program.programId,
    );
    let failed = false;
    try {
      await program.methods
        .claim()
        .accounts({ user: userB.publicKey, market: marketPda, position: posB, vault: vaultPda, userToken: ataB.address })
        .signers([userB])
        .rpc();
    } catch {
      failed = true;
    }
    assert.isTrue(failed, "losing position is rejected");
  });
});
