// ─────────────────────────────────────────────────────────────────────────────
// In-memory app store + replay engine + settlement service.
//
// A single long-lived instance is held on globalThis so it survives Next.js HMR
// and is shared across all route handlers in the server process. It is the
// app-level normalization of TxLINE data: fixtures, markets, positions,
// receipts, plus a version counter that drives the SSE stream.
// ─────────────────────────────────────────────────────────────────────────────

import { APP_VERSION, getConfig, USDC_UNIT } from "./config";
import { verifyValidation } from "./merkle";
import { createMarketsForFixture } from "./markets";
import { computePayouts, impliedProbabilities } from "./payout";
import { resolve } from "./predicate";
import { gameStateLabel, isFinalGameState, type StatSource } from "./stats";
import { createTxlineSource, type TxlineSource } from "./txline";
import { getSeedFixture, SEED_FIXTURES, type ReplayEvent } from "./seed/fixtures";
import type {
  Fixture,
  Market,
  Position,
  ReplayState,
  SettlementReceipt,
} from "./types";

const TICK_MS = 250;
const DEFAULT_SPEED = 2; // simulated minutes advanced per tick

function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

function fakeSig(seed: string): string {
  // 88-char base58-ish pseudo signature for off-chain (demo) settlement.
  const chars = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  let out = "";
  for (let i = 0; i < 88; i++) {
    h = (h * 1103515245 + 12345) >>> 0;
    out += chars[h % chars.length];
  }
  return out;
}

export interface SettleOutcome {
  ok: boolean;
  receipt?: SettlementReceipt;
  error?: string;
  status: Market["status"];
}

class Store {
  bootTime = nowSec();
  source: TxlineSource;
  fixtures = new Map<string, Fixture>();
  markets = new Map<string, Market>();
  positions = new Map<string, Position>();
  receipts = new Map<string, SettlementReceipt>();
  settleErrors = new Map<string, string>();
  version = 0;
  private subscribers = new Set<(v: number) => void>();
  // Markets with an in-flight settlement, to serialize concurrent settle calls.
  private settling = new Set<string>();

  // Replay engine state
  replay = {
    activeFixtureId: null as string | null,
    playing: false,
    speed: DEFAULT_SPEED,
    clock: 0,
    cursor: 0,
    finished: false,
    timer: null as NodeJS.Timeout | null,
  };

  constructor() {
    this.source = createTxlineSource(this.bootTime);
    this.seed();
  }

  // ── seeding ────────────────────────────────────────────────────────────
  seed() {
    this.fixtures.clear();
    this.markets.clear();
    this.positions.clear();
    this.receipts.clear();
    this.settleErrors.clear();
    const created = this.bootTime;
    for (const sf of SEED_FIXTURES) {
      const fixture: Fixture = {
        fixtureId: sf.fixtureId,
        competitionId: sf.competitionId,
        competition: sf.competition,
        homeTeamId: sf.homeTeamId,
        homeTeam: sf.homeTeam,
        awayTeamId: sf.awayTeamId,
        awayTeam: sf.awayTeam,
        kickoffTime: this.bootTime + sf.kickoffOffsetMin * 60,
        status: "open",
        txlineSource: this.source.mode,
        minute: 0,
        gameState: 1,
        gameStateLabel: gameStateLabel(1),
        score: { home: 0, away: 0 },
        corners: { home: 0, away: 0 },
        yellowCards: { home: 0, away: 0 },
        redCards: { home: 0, away: 0 },
        lastSeq: 0,
      };
      this.fixtures.set(fixture.fixtureId, fixture);
      const { markets, seedPositions } = createMarketsForFixture(fixture, created);
      for (const m of markets) this.markets.set(m.marketId, m);
      for (const p of seedPositions) this.positions.set(p.positionId, p);
    }
  }

  // ── pub/sub for SSE ──────────────────────────────────────────────────────
  subscribe(cb: (v: number) => void): () => void {
    this.subscribers.add(cb);
    return () => this.subscribers.delete(cb);
  }
  private bump() {
    this.version++;
    for (const cb of this.subscribers) {
      try {
        cb(this.version);
      } catch {
        /* ignore */
      }
    }
  }

  // ── reads ────────────────────────────────────────────────────────────────
  listFixtures(): Fixture[] {
    return [...this.fixtures.values()].sort((a, b) => a.kickoffTime - b.kickoffTime);
  }
  getFixture(id: string) {
    return this.fixtures.get(id);
  }
  listMarkets(): Market[] {
    return [...this.markets.values()];
  }
  marketsForFixture(fixtureId: string): Market[] {
    return [...this.markets.values()].filter((m) => m.fixtureId === fixtureId);
  }
  getMarket(id: string) {
    return this.markets.get(id);
  }
  positionsForMarket(marketId: string): Position[] {
    return [...this.positions.values()].filter((p) => p.marketId === marketId);
  }
  positionsForWallet(wallet: string): Position[] {
    return [...this.positions.values()].filter((p) => p.wallet === wallet);
  }
  getReceipt(id: string) {
    return this.receipts.get(id);
  }
  listReceipts(): SettlementReceipt[] {
    return [...this.receipts.values()].sort((a, b) => b.createdAt - a.createdAt);
  }
  impliedFor(market: Market) {
    return impliedProbabilities(
      market.outcomes.map((o) => o.id),
      market.pools,
    );
  }
  statSource(fixture: Fixture): StatSource {
    return {
      score: fixture.score,
      corners: fixture.corners,
      yellowCards: fixture.yellowCards,
      redCards: fixture.redCards,
    };
  }
  settleError(marketId: string) {
    return this.settleErrors.get(marketId);
  }

  /** Markets awaiting settlement, for the keeper dashboard. */
  keeperQueue(): Market[] {
    return [...this.markets.values()]
      .filter((m) => m.status === "settlement_ready" || m.status === "proof_pending")
      .sort((a, b) => a.fixtureId.localeCompare(b.fixtureId));
  }

  isEntryOpen(market: Market): boolean {
    return market.status === "open" && nowSec() < market.lockTime;
  }

  // ── position entry ─────────────────────────────────────────────────────
  enterPosition(args: {
    marketId: string;
    wallet: string;
    outcome: string;
    amount: number;
  }): Position {
    const market = this.markets.get(args.marketId);
    if (!market) throw new Error("Market not found");
    if (market.status !== "open") throw new Error(`Market is ${market.status} — entry closed`);
    if (nowSec() >= market.lockTime) throw new Error("Market locked — lock time has passed");
    if (!market.outcomes.some((o) => o.id === args.outcome)) {
      throw new Error(`Unknown outcome "${args.outcome}"`);
    }
    if (!Number.isFinite(args.amount) || args.amount <= 0) {
      throw new Error("Amount must be positive");
    }
    const positionId = `pos-${market.marketId}-${args.wallet.slice(0, 6)}-${this.positions.size}-${Date.now()}`;
    const position: Position = {
      positionId,
      marketId: market.marketId,
      fixtureId: market.fixtureId,
      wallet: args.wallet,
      outcome: args.outcome,
      amount: Math.floor(args.amount),
      createdAt: nowSec(),
      claimStatus: "open",
    };
    this.positions.set(positionId, position);
    market.pools[args.outcome] = (market.pools[args.outcome] ?? 0) + position.amount;
    this.bump();
    return position;
  }

  // ── settlement ───────────────────────────────────────────────────────────
  async settleMarket(marketId: string): Promise<SettleOutcome> {
    const market = this.markets.get(marketId);
    if (!market) return { ok: false, error: "Market not found", status: "open" };

    // Idempotent: already settled markets just return their receipt.
    if (market.status === "settled" && market.settlementReceiptId) {
      return {
        ok: true,
        receipt: this.receipts.get(market.settlementReceiptId),
        status: "settled",
      };
    }

    // Serialize concurrent settle calls for the same market: settlement is
    // deterministic, but a lock avoids duplicate proof fetches / position writes.
    if (this.settling.has(marketId)) {
      return { ok: false, error: "Settlement already in progress", status: market.status };
    }
    this.settling.add(marketId);
    try {
      return await this.settleLocked(marketId, market);
    } finally {
      this.settling.delete(marketId);
    }
  }

  private async settleLocked(marketId: string, market: Market): Promise<SettleOutcome> {
    const fixture = this.fixtures.get(market.fixtureId);
    if (!fixture) return { ok: false, error: "Fixture not found", status: market.status };
    if (!isFinalGameState(fixture.gameState)) {
      return {
        ok: false,
        error: "Match is not final yet — settlement cannot proceed",
        status: market.status,
      };
    }

    const cfg = getConfig();
    const predicate = market.predicate;
    const statKey = predicate.statRefs[0];
    const statKey2 = predicate.statRefs.length > 1 ? predicate.statRefs[1] : undefined;
    const finalStats = this.statSource(fixture);

    // 1) Fetch proof material from TxLINE (or generate from replay).
    let proof;
    try {
      proof = await this.source.getStatValidation({
        fixtureId: fixture.fixtureId,
        seq: fixture.lastSeq,
        statKey,
        statKey2,
        finalStats,
      });
    } catch (e: any) {
      market.status = "proof_pending";
      this.settleErrors.set(marketId, `Proof unavailable: ${e?.message ?? e}`);
      this.bump();
      return { ok: false, error: this.settleErrors.get(marketId), status: market.status };
    }

    // 2) Verify the proof. Replay proofs are off-chain-authoritative; live
    //    proofs are authoritative on-chain (see RISKS.md).
    let validationStatus: SettlementReceipt["validationStatus"];
    if (proof.source === "replay") {
      const v = verifyValidation(proof.validation, proof.mainRoot);
      if (!v.ok) {
        market.status = "proof_pending";
        this.settleErrors.set(
          marketId,
          `Proof verification failed (stage1=${v.stage1StatToEvent} stage2=${v.stage2EventToSubtree} stage3=${v.stage3SummaryToRoot})`,
        );
        this.bump();
        return { ok: false, error: this.settleErrors.get(marketId), status: market.status };
      }
      validationStatus = "verified_offchain";
    } else {
      // live
      validationStatus = cfg.settlementMode === "on_chain" ? "verified_onchain" : "verified_offchain";
    }

    // 3) Resolve the winning outcome deterministically.
    const result = resolve(predicate, finalStats);

    // 4) Compute parimutuel payouts and update positions.
    const positions = this.positionsForMarket(marketId);
    const payout = computePayouts(positions, market.pools, result.winningOutcome);
    for (const p of positions) {
      const amt = payout.payouts[p.positionId] ?? 0;
      if (payout.isPush) {
        p.claimStatus = "won";
        p.payout = amt;
      } else if (p.outcome === result.winningOutcome) {
        p.claimStatus = "won";
        p.payout = amt;
      } else {
        p.claimStatus = "lost";
        p.payout = 0;
      }
    }

    // 5) Build the receipt.
    const receiptId = `rcpt-${marketId}`;
    const receipt: SettlementReceipt = {
      receiptId,
      marketId,
      fixtureId: fixture.fixtureId,
      competition: fixture.competition,
      matchName: `${fixture.homeTeam} vs ${fixture.awayTeam}`,
      ruleText: market.ruleText,
      predicate,
      finalStats: result.finalStats,
      txlineProofRef: proof.endpoint,
      proofSource: proof.source,
      validation: proof.validation,
      merkleRoot: proof.mainRoot,
      rootAnchored: proof.anchored,
      validationStatus,
      validationTx:
        cfg.settlementMode === "on_chain" && proof.source === "live"
          ? undefined // populated by the keeper after the on-chain validateStat tx
          : undefined,
      settlementTx: cfg.settlementMode === "off_chain" ? fakeSig(`settle:${marketId}`) : undefined,
      winningOutcome: result.winningOutcome,
      payoutSummary: {
        totalPool: payout.totalPool,
        winningPool: payout.winningPool,
        losingPool: payout.losingPool,
        winners: payout.winners,
      },
      createdAt: nowSec(),
      appVersion: APP_VERSION,
    };
    this.receipts.set(receiptId, receipt);

    market.status = "settled";
    market.winningOutcome = result.winningOutcome;
    market.settlementReceiptId = receiptId;
    this.settleErrors.delete(marketId);
    this.bump();

    return { ok: true, receipt, status: "settled" };
  }

  /** Settle every ready market for a fixture (keeper convenience). */
  async settleFixture(fixtureId: string): Promise<SettleOutcome[]> {
    const out: SettleOutcome[] = [];
    for (const m of this.marketsForFixture(fixtureId)) {
      if (m.status === "settlement_ready" || m.status === "proof_pending") {
        out.push(await this.settleMarket(m.marketId));
      }
    }
    return out;
  }

  // ── claim ──────────────────────────────────────────────────────────────
  claim(positionId: string, wallet: string): { tx: string; payout: number } {
    const p = this.positions.get(positionId);
    if (!p) throw new Error("Position not found");
    if (p.wallet !== wallet) throw new Error("Position belongs to a different wallet");
    if (p.claimStatus === "lost") throw new Error("Losing position — nothing to claim");
    if (p.claimStatus === "open") throw new Error("Market not settled yet");
    if (p.claimStatus === "claimed") throw new Error("Already claimed");
    p.claimStatus = "claimed";
    const tx = fakeSig(`claim:${positionId}`);
    p.claimTx = tx;
    this.bump();
    return { tx, payout: p.payout ?? 0 };
  }

  // ── replay engine ─────────────────────────────────────────────────────────
  replayState(): ReplayState {
    const timeline = this.replay.activeFixtureId
      ? getSeedFixture(this.replay.activeFixtureId)?.timeline ?? []
      : [];
    return {
      fixtureId: this.replay.activeFixtureId,
      playing: this.replay.playing,
      speed: this.replay.speed,
      clock: this.replay.clock,
      cursor: this.replay.cursor,
      totalEvents: timeline.length,
      finished: this.replay.finished,
    };
  }

  private timeline(): ReplayEvent[] {
    if (!this.replay.activeFixtureId) return [];
    return getSeedFixture(this.replay.activeFixtureId)?.timeline ?? [];
  }

  private applyEvent(fixtureId: string, ev: ReplayEvent) {
    const f = this.fixtures.get(fixtureId);
    if (!f) return;
    f.minute = ev.minute;
    f.gameState = ev.gameState;
    f.gameStateLabel = gameStateLabel(ev.gameState);
    f.score = { ...ev.score };
    f.corners = { ...ev.corners };
    f.yellowCards = { ...ev.yellowCards };
    f.redCards = { ...ev.redCards };
    f.lastSeq = ev.seq;

    const final = isFinalGameState(ev.gameState);
    const live = ev.gameState >= 2 && !final;
    f.status = final ? "final" : live ? "live" : "open";

    for (const m of this.marketsForFixture(fixtureId)) {
      if (m.status === "settled") continue;
      if (final) m.status = "settlement_ready";
      else if (live) m.status = "locked";
      else m.status = "open";
    }
  }

  playReplay(fixtureId: string) {
    const sf = getSeedFixture(fixtureId);
    if (!sf) throw new Error("No replay timeline for this fixture");
    if (this.replay.activeFixtureId !== fixtureId) {
      this.replay.activeFixtureId = fixtureId;
      this.replay.clock = 0;
      this.replay.cursor = 0;
      this.replay.finished = false;
    }
    this.replay.playing = true;
    this.startTimer();
    this.bump();
  }

  pauseReplay() {
    this.replay.playing = false;
    this.stopTimer();
    this.bump();
  }

  setSpeed(speed: number) {
    this.replay.speed = Math.max(0.5, Math.min(16, speed));
    this.bump();
  }

  stepReplay(fixtureId?: string) {
    if (fixtureId && this.replay.activeFixtureId !== fixtureId) {
      this.replay.activeFixtureId = fixtureId;
      this.replay.clock = 0;
      this.replay.cursor = 0;
      this.replay.finished = false;
    }
    const tl = this.timeline();
    if (this.replay.cursor < tl.length) {
      const ev = tl[this.replay.cursor];
      this.applyEvent(this.replay.activeFixtureId!, ev);
      this.replay.clock = Math.max(this.replay.clock, ev.minute);
      this.replay.cursor++;
      if (this.replay.cursor >= tl.length) this.replay.finished = true;
    }
    this.bump();
  }

  /** Rewind a fixture to pre-match and reopen its markets (keeps user positions). */
  rewindFixture(fixtureId: string) {
    const f = this.fixtures.get(fixtureId);
    if (!f) return;
    if (this.replay.activeFixtureId === fixtureId) {
      this.pauseReplay();
      this.replay.clock = 0;
      this.replay.cursor = 0;
      this.replay.finished = false;
    }
    f.minute = 0;
    f.gameState = 1;
    f.gameStateLabel = gameStateLabel(1);
    f.score = { home: 0, away: 0 };
    f.corners = { home: 0, away: 0 };
    f.yellowCards = { home: 0, away: 0 };
    f.redCards = { home: 0, away: 0 };
    f.lastSeq = 0;
    f.status = "open";
    for (const m of this.marketsForFixture(fixtureId)) {
      m.status = "open";
      m.winningOutcome = undefined;
      if (m.settlementReceiptId) {
        this.receipts.delete(m.settlementReceiptId);
        m.settlementReceiptId = undefined;
      }
      this.settleErrors.delete(m.marketId);
    }
    for (const p of this.positions.values()) {
      if (p.fixtureId === fixtureId) {
        p.claimStatus = "open";
        p.payout = undefined;
        p.claimTx = undefined;
      }
    }
    this.bump();
  }

  resetDemo() {
    this.stopTimer();
    this.bootTime = nowSec();
    this.replay = {
      activeFixtureId: null,
      playing: false,
      speed: DEFAULT_SPEED,
      clock: 0,
      cursor: 0,
      finished: false,
      timer: null,
    };
    this.seed();
    this.bump();
  }

  private startTimer() {
    if (this.replay.timer) return;
    this.replay.timer = setInterval(() => this.tick(), TICK_MS);
  }
  private stopTimer() {
    if (this.replay.timer) {
      clearInterval(this.replay.timer);
      this.replay.timer = null;
    }
  }
  private tick() {
    if (!this.replay.playing || !this.replay.activeFixtureId) {
      this.stopTimer();
      return;
    }
    const tl = this.timeline();
    this.replay.clock += this.replay.speed;
    let applied = false;
    while (this.replay.cursor < tl.length && tl[this.replay.cursor].minute <= this.replay.clock) {
      this.applyEvent(this.replay.activeFixtureId, tl[this.replay.cursor]);
      this.replay.cursor++;
      applied = true;
    }
    if (this.replay.cursor >= tl.length) {
      this.replay.finished = true;
      this.replay.playing = false;
      this.stopTimer();
      applied = true;
    }
    if (applied) this.bump();
  }
}

// ── singleton ───────────────────────────────────────────────────────────────
declare global {
  // eslint-disable-next-line no-var
  var __FWM_STORE__: Store | undefined;
}

export function getStore(): Store {
  if (!globalThis.__FWM_STORE__) {
    globalThis.__FWM_STORE__ = new Store();
  }
  return globalThis.__FWM_STORE__;
}

export type { Store };
