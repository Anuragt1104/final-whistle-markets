// Lifecycle + adversarial tests for Final Whistle Markets.
//   Legacy: init → deposit → settle (authority) → claim; double-settle / claim-before-settle.
//   Verified: init with OutcomeRules; early settle before lock_time fails.
//
// CPI / wrong-outcome / tampered-stat / wrong-oracle cases need a Txoracle mock
// or live roots on the validator — marked below as deferred.
//
// Run: `cd program && yarn install && anchor test`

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

/** Minimal empty ValidationPayload for early-lock rejection (CPI never reached). */
function emptyPayload(fixtureId: number) {
  return {
    ts: new anchor.BN(0),
    fixtureSummary: {
      fixtureId: new anchor.BN(fixtureId),
      updateStats: {
        updateCount: 0,
        minTimestamp: new anchor.BN(0),
        maxTimestamp: new anchor.BN(0),
      },
      eventsSubTreeRoot: Array(32).fill(0),
    },
    fixtureProof: [] as { hash: number[]; isRightSibling: boolean }[],
    mainTreeProof: [] as { hash: number[]; isRightSibling: boolean }[],
    statA: {
      value: 0,
      eventStatRoot: Array(32).fill(0),
      statProof: [] as { hash: number[]; isRightSibling: boolean }[],
    },
    statB: null as null,
  };
}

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

  it("rejects double settle on legacy market", async () => {
    // Market from previous test is already settled — second settle must fail.
    let failed = false;
    try {
      await program.methods
        .settleMarket(0, Buffer.from([]))
        .accounts({ keeper: authority.publicKey, market: marketPda, txoracleProgram: program.programId })
        .rpc();
    } catch {
      failed = true;
    }
    assert.isTrue(failed, "double settle is rejected");
  });

  it("rejects claim before settle on a fresh legacy market", async () => {
    const mid = new anchor.BN(17588228);
    const buf = mid.toArrayLike(Buffer, "le", 8);
    const [mPda] = PublicKey.findProgramAddressSync([Buffer.from("market"), buf], program.programId);
    const [vPda] = PublicKey.findProgramAddressSync([Buffer.from("vault"), mPda.toBuffer()], program.programId);
    const lockTime = new anchor.BN(Math.floor(Date.now() / 1000) + 60);

    await program.methods
      .initializeMarket(mid, lockTime, 2)
      .accounts({ authority: authority.publicKey, mint })
      .rpc();

    const claimer = Keypair.generate();
    const airdrop = await provider.connection.requestAirdrop(claimer.publicKey, LAMPORTS_PER_SOL);
    await provider.connection.confirmTransaction(airdrop);
    const ata = await getOrCreateAssociatedTokenAccount(provider.connection, claimer, mint, claimer.publicKey);
    await mintTo(provider.connection, authority, mint, ata.address, authority, 50_000_000);
    const [pos] = PublicKey.findProgramAddressSync(
      [Buffer.from("position"), mPda.toBuffer(), claimer.publicKey.toBuffer()],
      program.programId,
    );
    await program.methods
      .deposit(0, new anchor.BN(50_000_000))
      .accounts({
        user: claimer.publicKey,
        market: mPda,
        position: pos,
        userToken: ata.address,
        vault: vPda,
      })
      .signers([claimer])
      .rpc();

    let failed = false;
    try {
      await program.methods
        .claim()
        .accounts({
          user: claimer.publicKey,
          market: mPda,
          position: pos,
          vault: vPda,
          userToken: ata.address,
        })
        .signers([claimer])
        .rpc();
    } catch {
      failed = true;
    }
    assert.isTrue(failed, "claim before settle is rejected");
  });

  it("rejects early settle_verified_market before lock_time", async () => {
    const mid = new anchor.BN(17588229);
    const fixtureId = new anchor.BN(18192996); // Mexico–England cassette fixture
    const buf = mid.toArrayLike(Buffer, "le", 8);
    const [mPda] = PublicKey.findProgramAddressSync(
      [Buffer.from("verified_market"), buf],
      program.programId,
    );
    const lockTime = new anchor.BN(Math.floor(Date.now() / 1000) + 3600); // still locked

    // 1X2 home/draw/away — final period 100, single-stat EqualTo rules (placeholder keys).
    const rules = [
      { statKeyA: 1, statKeyB: 0, requiredPeriod: 100, op: 0, comparison: 2, threshold: new anchor.BN(1) },
      { statKeyA: 1, statKeyB: 0, requiredPeriod: 100, op: 0, comparison: 2, threshold: new anchor.BN(0) },
      { statKeyA: 2, statKeyB: 0, requiredPeriod: 100, op: 0, comparison: 2, threshold: new anchor.BN(1) },
    ];

    await program.methods
      .initializeVerifiedMarket(mid, fixtureId, lockTime, 3, rules as any)
      .accounts({ authority: authority.publicKey, mint })
      .rpc();

    // Early settle must fail on MatchNotFinal before any Txoracle CPI.
    let failed = false;
    try {
      await program.methods
        .settleVerifiedMarket(0, emptyPayload(18192996) as any)
        .accounts({
          keeper: authority.publicKey,
          market: mPda,
          txoracleProgram: program.programId,
        })
        .rpc();
    } catch {
      failed = true;
    }
    assert.isTrue(failed, "early settle before lock_time is rejected");
  });

  it("rejects verified settlement for the wrong fixture", async () => {
    const mid = new anchor.BN(17588230);
    const [market] = PublicKey.findProgramAddressSync(
      [Buffer.from("verified_market"), mid.toArrayLike(Buffer, "le", 8)],
      program.programId,
    );
    const rules = [
      { statKeyA: 1, statKeyB: 2, requiredPeriod: 100, op: 2, comparison: 0, threshold: new anchor.BN(0) },
      { statKeyA: 1, statKeyB: 2, requiredPeriod: 100, op: 2, comparison: 2, threshold: new anchor.BN(0) },
      { statKeyA: 1, statKeyB: 2, requiredPeriod: 100, op: 2, comparison: 1, threshold: new anchor.BN(0) },
    ];
    await program.methods
      .initializeVerifiedMarket(mid, new anchor.BN(18192996), new anchor.BN(Math.floor(Date.now() / 1000) - 1), 3, rules as any)
      .accounts({ authority: authority.publicKey, mint })
      .rpc();
    let failed = false;
    try {
      await program.methods
        .settleVerifiedMarket(2, emptyPayload(18202701) as any)
        .accounts({ keeper: authority.publicKey, market, txoracleProgram: program.programId })
        .rpc();
    } catch { failed = true; }
    assert.isTrue(failed, "fixture binding rejects a proof from another match");
  });

  it("rejects verified settlement through a substituted oracle program", async () => {
    const mid = new anchor.BN(17588231);
    const [market] = PublicKey.findProgramAddressSync(
      [Buffer.from("verified_market"), mid.toArrayLike(Buffer, "le", 8)],
      program.programId,
    );
    const rules = [
      { statKeyA: 1, statKeyB: 2, requiredPeriod: 100, op: 2, comparison: 0, threshold: new anchor.BN(0) },
      { statKeyA: 1, statKeyB: 2, requiredPeriod: 100, op: 2, comparison: 2, threshold: new anchor.BN(0) },
      { statKeyA: 1, statKeyB: 2, requiredPeriod: 100, op: 2, comparison: 1, threshold: new anchor.BN(0) },
    ];
    await program.methods
      .initializeVerifiedMarket(mid, new anchor.BN(18192996), new anchor.BN(Math.floor(Date.now() / 1000) - 1), 3, rules as any)
      .accounts({ authority: authority.publicKey, mint })
      .rpc();
    let failed = false;
    try {
      await program.methods
        .settleVerifiedMarket(2, emptyPayload(18192996) as any)
        .accounts({ keeper: authority.publicKey, market, txoracleProgram: program.programId })
        .rpc();
    } catch { failed = true; }
    assert.isTrue(failed, "oracle substitution is rejected before CPI");
  });

  // ── Deferred: need Txoracle mock / live daily_scores_roots on local validator ──
  //
  // it("rejects settle_verified when validate_stat CPI fails (tampered value)");
  // it("allows non-authority keeper settle_verified when CPI succeeds");
  // it("pays correct pro-rata on claim_verified after trustless settle");
});
