// ─────────────────────────────────────────────────────────────────────────────
// In-memory app store + replay engine + settlement service.
//
// The economic core is an LMSR AMM (lib/amm.ts): users buy/sell outcome shares
// against a live market maker, prices move continuously, and winning shares
// redeem at 1 mock-USDC (100¢) at settlement. Wallet balances, holdings and
// price history all live here. A single instance is held on globalThis so it
// survives HMR and is shared across route handlers.
// ─────────────────────────────────────────────────────────────────────────────

import { APP_VERSION, getConfig, USDC_UNIT } from "./config";
import { prices as ammPrices, sharesForBudget, sellShares as ammSell } from "./amm";
import { verifyValidation } from "./merkle";
import { createMarketsForFixture, createMicroMarket } from "./markets";
import { normalizeLiveFrame, normalizeReplayEvent, TRIGGERS, triggerByName } from "./liveEngine";
import { resolve } from "./predicate";
import { gameStateLabel, isFinalGameState, type StatSource } from "./stats";
import { createTxlineSource, type TxlineSource, type NormalizedFixture, type ScoreState } from "./txline";
import { getSeedFixture, SEED_FIXTURES, type ReplayEvent } from "./seed/fixtures";
import type {
  Fixture,
  Market,
  MatchEvent,
  Position,
  ReplayState,
  SettlementReceipt,
  WalletAccount,
} from "./types";

const TICK_MS = 250;
const DEFAULT_SPEED = 2;
const STARTING_BALANCE = 5000 * USDC_UNIT; // every wallet starts with 5,000 mUSDC
const MAX_HISTORY = 80;
// Seed fixtures split: the first FINISHED_COUNT are treated as already played.
const FINISHED_COUNT = 3;

export type FixtureCategory = "upcoming" | "live" | "finished";

function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

function fakeSig(seed: string): string {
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

/** Run `fn` over items with bounded concurrency. */
async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      await fn(items[idx]);
    }
  });
  await Promise.all(workers);
}

export interface SettleOutcome {
  ok: boolean;
  receipt?: SettlementReceipt;
  error?: string;
  status: Market["status"];
}

export interface TradeResult {
  shares: number;
  cost: number; // base units (negative-cost sells return proceeds)
  avgPrice: number;
  newBalance: number;
  prices: Record<string, number>;
}

class Store {
  bootTime = nowSec();
  source: TxlineSource;
  fixtures = new Map<string, Fixture>();
  markets = new Map<string, Market>();
  positions = new Map<string, Position>();
  receipts = new Map<string, SettlementReceipt>();
  accounts = new Map<string, WalletAccount>();
  settleErrors = new Map<string, string>();
  version = 0;
  liveLoading = false;
  liveError: string | null = null;
  private subscribers = new Set<(v: number) => void>();
  private settling = new Set<string>();
  private livePollTimer: NodeJS.Timeout | null = null;
  // Per-fixture high-water mark for the event reducer (Seq monotonicity / dedupe).
  private lastProcessedSeq = new Map<string, number>();
  // Live SSE pump state (real-time event stream → ingestEvent).
  private streamStop: (() => void) | null = null;
  streamConnected = false;
  // Cached Participant1IsHome per fixture (frames may omit it) + match-clock
  // estimate for the deadline sweep between events.
  private p1IsHome = new Map<string, boolean>();
  private liveClock = new Map<string, { clockSec: number; wallMs: number; running: boolean }>();
  // Short per-fixture history (most-recent first) so openers can read the play
  // (e.g. "was this free kick preceded by dangerous possession?").
  private recentEvents = new Map<string, MatchEvent[]>();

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
    if (this.source.mode === "live") {
      this.liveLoading = true;
      void this.ensureLive();
    } else {
      this.seed();
    }
  }

  // Lazy, awaitable live bootstrap. On serverless hosts the constructor's async
  // load can be frozen mid-flight when the first response returns — so routes
  // AWAIT this instead, guaranteeing the fixture load completes inside a
  // request. Retries automatically if a previous attempt was killed or failed.
  private livePromise: Promise<void> | null = null;
  async ensureLive(): Promise<void> {
    if (this.source.mode !== "live") return;
    if (this.fixtures.size > 0) return;
    if (!this.livePromise) {
      this.liveLoading = true;
      this.livePromise = this.loadLive().finally(() => {
        this.livePromise = null;
      });
    }
    await this.livePromise;
  }

  // ── live loading (real TxLINE data) ──────────────────────────────────────
  private static MAX_FINISHED = 24;

  private makeFixtureFromLive(nf: NormalizedFixture): Fixture {
    return {
      fixtureId: nf.fixtureId,
      competitionId: nf.competitionId,
      competition: nf.competition,
      homeTeamId: nf.homeTeamId,
      homeTeam: nf.homeTeam,
      awayTeamId: nf.awayTeamId,
      awayTeam: nf.awayTeam,
      kickoffTime: nf.kickoffTime,
      status: "open",
      txlineSource: "live",
      minute: 0,
      gameState: 1,
      gameStateLabel: gameStateLabel(1),
      score: { home: 0, away: 0 },
      corners: { home: 0, away: 0 },
      yellowCards: { home: 0, away: 0 },
      redCards: { home: 0, away: 0 },
      lastSeq: 0,
    };
  }

  // A match is LIVE only within a plausible window after kickoff AND with active
  // feed evidence (running clock or a very recent event). Everything else that
  // has kicked off is FINISHED — so a match that ended 40h ago is never "live".
  private static LIVE_WINDOW_SEC = 3 * 3600; // ~ regulation + ET + stoppage
  private static LIVE_EVENT_FRESH_MS = 25 * 60 * 1000; // event within 25 min

  private applyLiveScore(fixtureId: string, s: ScoreState) {
    const f = this.fixtures.get(fixtureId);
    if (!f) return;
    // The 30s snapshot poll is only a fallback reconciler: if the SSE pump has
    // already ingested a fresher event, the snapshot is stale — skip it so it
    // can't roll fixture state backwards.
    if (s.lastSeq <= (this.lastProcessedSeq.get(fixtureId) ?? 0)) return;
    f.score = s.score;
    f.corners = s.corners;
    f.yellowCards = s.yellowCards;
    f.redCards = s.redCards;
    f.lastSeq = s.lastSeq;

    const nowMs = Date.now();
    const ageSec = Math.floor(nowMs / 1000) - f.kickoffTime;
    const eventFresh = s.lastEventTs > 0 && nowMs - s.lastEventTs < Store.LIVE_EVENT_FRESH_MS;
    const live =
      ageSec >= 0 &&
      ageSec < Store.LIVE_WINDOW_SEC &&
      !s.statusFinal &&
      (s.clockRunning || eventFresh);
    const finished = s.statusFinal || (ageSec >= 0 && !live);

    f.gameState = finished ? 5 : live ? 2 : 1;
    f.gameStateLabel = gameStateLabel(f.gameState);
    f.status = finished ? "final" : live ? "live" : "open";
    f.minute = live ? s.minute : finished ? Math.max(s.minute, 90) : 0;
    for (const m of this.marketsForFixture(fixtureId)) {
      if (m.kind === "micro" || m.status === "settled") continue; // micros own their lifecycle
      m.status = finished ? "settlement_ready" : live ? "live" : "open";
    }
  }

  private async loadLive() {
    try {
      const list = await this.source.listFixtures();
      const now = nowSec();
      const upcoming = list.filter((f) => f.kickoffTime > now).sort((a, b) => a.kickoffTime - b.kickoffTime);
      const past = list.filter((f) => f.kickoffTime <= now).sort((a, b) => b.kickoffTime - a.kickoffTime);
      const scoredCandidates = past.slice(0, Store.MAX_FINISHED + 12);
      const selected = [...upcoming, ...scoredCandidates];

      for (const nf of selected) {
        if (this.fixtures.has(nf.fixtureId)) continue;
        const fixture = this.makeFixtureFromLive(nf);
        this.fixtures.set(fixture.fixtureId, fixture);
        const { markets } = createMarketsForFixture(fixture, this.bootTime);
        for (const m of markets) this.markets.set(m.marketId, m);
      }
      this.liveLoading = false;
      this.bump(); // schedule shows immediately; scores fill in next

      // Fetch scores for started/finished fixtures (bounded concurrency).
      await mapLimit(scoredCandidates, 6, async (nf) => {
        try {
          const s = await this.source.getScores(nf.fixtureId);
          if (s) this.applyLiveScore(nf.fixtureId, s);
        } catch {
          /* leave as scheduled */
        }
      });

      // Fallback: a fixture whose kickoff has passed but returned no score
      // coverage is treated as FINISHED, never live (live matches emit events).
      const t = nowSec();
      for (const f of this.fixtures.values()) {
        if (f.gameState !== 1 || f.kickoffTime >= t) continue;
        f.gameState = 5;
        f.gameStateLabel = gameStateLabel(5);
        f.status = "final";
        f.minute = 90;
        for (const m of this.marketsForFixture(f.fixtureId)) {
          if (m.status === "settled") continue;
          m.status = "settlement_ready";
        }
      }

      this.bump();
      this.startLivePoll();
      this.startLivePump();
    } catch (e: any) {
      this.liveLoading = false;
      this.liveError = e?.message ?? String(e);
      this.bump();
    }
  }

  // ── live SSE pump: real-time frames → the same ingestEvent reducer ───────
  // One global stream covers every fixture; frames for fixtures we track are
  // normalized (home/away mapping via Participant1IsHome) and ingested — so
  // micro-markets open/lock/settle on real matches exactly like in replay.
  private startLivePump() {
    if (this.streamStop || !this.source.streamEvents) return;
    this.streamStop = this.source.streamEvents({
      onFrame: (raw) => {
        const fixtureId = String(raw?.FixtureId ?? "");
        if (!this.fixtures.has(fixtureId)) return; // not a tracked fixture
        if (typeof raw?.Participant1IsHome === "boolean") {
          this.p1IsHome.set(fixtureId, raw.Participant1IsHome);
        }
        const ev = normalizeLiveFrame(fixtureId, raw, this.p1IsHome.get(fixtureId) ?? true);
        if (ev.clockSec > 0 || ev.clockRunning) {
          this.liveClock.set(fixtureId, {
            clockSec: ev.clockSec,
            wallMs: Date.now(),
            running: ev.clockRunning,
          });
        }
        this.ingestEvent(ev);
      },
      onStatus: (s) => {
        const connected = s === "connected";
        if (connected !== this.streamConnected) {
          this.streamConnected = connected;
          this.bump();
        }
      },
    });
  }
  private stopLivePump() {
    this.streamStop?.();
    this.streamStop = null;
    this.streamConnected = false;
  }

  private startLivePoll() {
    if (this.livePollTimer) return;
    // Reconciler: refresh in-play fixtures every 30s (covers stream gaps) and
    // run the micro deadline sweep against the estimated match clock.
    this.livePollTimer = setInterval(() => void this.pollLive(), 30_000);
  }
  private async pollLive() {
    const now = nowSec();
    const live = [...this.fixtures.values()].filter(
      (f) => f.kickoffTime <= now && f.gameState !== 5 && f.status !== "final",
    );
    // Deadline sweep between events: estimate the clock from the last frame.
    for (const f of live) {
      const c = this.liveClock.get(f.fixtureId);
      if (c?.running) {
        const estimated = c.clockSec + (Date.now() - c.wallMs) / 1000;
        this.sweepMicroDeadlines(f.fixtureId, estimated);
      }
    }
    for (const f of live) {
      try {
        const s = await this.source.getScores(f.fixtureId);
        if (s) this.applyLiveScore(f.fixtureId, s);
      } catch {
        /* ignore */
      }
    }
    if (live.length) this.bump();
  }

  // ── seeding ────────────────────────────────────────────────────────────
  seed() {
    this.fixtures.clear();
    this.markets.clear();
    this.positions.clear();
    this.receipts.clear();
    this.accounts.clear();
    this.settleErrors.clear();
    this.lastProcessedSeq.clear(); // else post-reset replay events get deduped
    this.recentEvents.clear();

    SEED_FIXTURES.forEach((sf, idx) => {
      const finished = idx < FINISHED_COUNT;
      // Finished games kicked off in the past; upcoming ones are ahead of now.
      const kickoffTime = finished
        ? this.bootTime - (idx + 1) * 3 * 3600
        : this.bootTime + sf.kickoffOffsetMin * 60;

      const fixture: Fixture = {
        fixtureId: sf.fixtureId,
        competitionId: sf.competitionId,
        competition: sf.competition,
        homeTeamId: sf.homeTeamId,
        homeTeam: sf.homeTeam,
        awayTeamId: sf.awayTeamId,
        awayTeam: sf.awayTeam,
        kickoffTime,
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
      const { markets } = createMarketsForFixture(fixture, this.bootTime);
      for (const m of markets) this.markets.set(m.marketId, m);

      // Fast-forward finished fixtures to their final state (sync).
      if (finished) {
        for (const ev of sf.timeline) this.applyEvent(fixture.fixtureId, ev);
      }
    });
  }

  // ── pub/sub ──────────────────────────────────────────────────────────────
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
    return [...this.positions.values()].filter((p) => p.wallet === wallet && p.shares > 1e-9);
  }
  getReceipt(id: string) {
    return this.receipts.get(id);
  }
  listReceipts(): SettlementReceipt[] {
    return [...this.receipts.values()].sort((a, b) => b.createdAt - a.createdAt);
  }
  settleError(marketId: string) {
    return this.settleErrors.get(marketId);
  }

  fixtureCategory(f: Fixture): FixtureCategory {
    if (isFinalGameState(f.gameState) || f.status === "final") return "finished";
    if (f.status === "live" || (f.gameState >= 2 && !isFinalGameState(f.gameState))) return "live";
    return "upcoming";
  }

  private qArr(m: Market): number[] {
    return m.outcomes.map((o) => m.q[o.id] ?? 0);
  }

  /** Current AMM prices (implied probabilities) keyed by outcome id. */
  impliedFor(m: Market): Record<string, number> {
    const p = ammPrices(this.qArr(m), m.b);
    const rec: Record<string, number> = {};
    m.outcomes.forEach((o, i) => (rec[o.id] = p[i]));
    return rec;
  }

  statSource(fixture: Fixture): StatSource {
    return {
      score: fixture.score,
      corners: fixture.corners,
      yellowCards: fixture.yellowCards,
      redCards: fixture.redCards,
    };
  }

  keeperQueue(): Market[] {
    return [...this.markets.values()]
      .filter((m) => m.status === "settlement_ready" || m.status === "proof_pending")
      .sort((a, b) => a.fixtureId.localeCompare(b.fixtureId));
  }

  /** Markets accept trades until locked/final. `locked` covers micro-markets
   *  whose resolving event has arrived — trading is closed the same JS turn. */
  isTradable(market: Market): boolean {
    return !["locked", "settlement_ready", "proof_pending", "settled"].includes(market.status);
  }

  // ── wallet accounts ──────────────────────────────────────────────────────
  ensureWallet(wallet: string): WalletAccount {
    let a = this.accounts.get(wallet);
    if (!a) {
      a = { wallet, balance: STARTING_BALANCE, createdAt: nowSec() };
      this.accounts.set(wallet, a);
    }
    return a;
  }
  getBalance(wallet: string): number {
    return this.ensureWallet(wallet).balance;
  }

  private pushHistory(m: Market) {
    const p = this.impliedFor(m);
    m.priceHistory.push({ t: nowSec(), p });
    if (m.priceHistory.length > MAX_HISTORY) m.priceHistory.splice(0, m.priceHistory.length - MAX_HISTORY);
  }

  // ── trading ────────────────────────────────────────────────────────────
  /** Preview a buy of `budgetWhole` mock-USDC on an outcome. */
  quoteBuy(marketId: string, outcome: string, budgetWhole: number) {
    const m = this.markets.get(marketId);
    if (!m) throw new Error("Market not found");
    const i = m.outcomes.findIndex((o) => o.id === outcome);
    if (i < 0) throw new Error("Unknown outcome");
    return sharesForBudget(this.qArr(m), m.b, i, budgetWhole);
  }

  buy(marketId: string, wallet: string, outcome: string, budgetWhole: number): TradeResult {
    const m = this.markets.get(marketId);
    if (!m) throw new Error("Market not found");
    if (!this.isTradable(m)) throw new Error(`Market is ${m.status} — trading closed`);
    const i = m.outcomes.findIndex((o) => o.id === outcome);
    if (i < 0) throw new Error(`Unknown outcome "${outcome}"`);
    if (!Number.isFinite(budgetWhole) || budgetWhole <= 0) throw new Error("Amount must be positive");

    const acct = this.ensureWallet(wallet);
    const budgetBase = Math.round(budgetWhole * USDC_UNIT);
    if (acct.balance < budgetBase) throw new Error("Insufficient mock-USDC balance");

    const quote = sharesForBudget(this.qArr(m), m.b, i, budgetWhole);
    const costBase = Math.min(budgetBase, Math.round(quote.cost * USDC_UNIT));

    m.q[outcome] = (m.q[outcome] ?? 0) + quote.shares;
    acct.balance -= costBase;
    m.volume += costBase;

    const posId = `pos-${marketId}-${wallet.slice(0, 8)}-${outcome}`;
    let pos = this.positions.get(posId);
    if (!pos) {
      pos = {
        positionId: posId,
        marketId,
        fixtureId: m.fixtureId,
        wallet,
        outcome,
        shares: 0,
        costBasis: 0,
        createdAt: nowSec(),
        updatedAt: nowSec(),
        claimStatus: "open",
      };
      this.positions.set(posId, pos);
    }
    pos.shares += quote.shares;
    pos.costBasis += costBase;
    pos.updatedAt = nowSec();

    this.pushHistory(m);
    this.bump();
    return {
      shares: quote.shares,
      cost: costBase,
      avgPrice: quote.avgPrice,
      newBalance: acct.balance,
      prices: this.impliedFor(m),
    };
  }

  sell(marketId: string, wallet: string, outcome: string, sharesToSell: number): TradeResult {
    const m = this.markets.get(marketId);
    if (!m) throw new Error("Market not found");
    if (!this.isTradable(m)) throw new Error(`Market is ${m.status} — trading closed`);
    const i = m.outcomes.findIndex((o) => o.id === outcome);
    if (i < 0) throw new Error(`Unknown outcome "${outcome}"`);

    const posId = `pos-${marketId}-${wallet.slice(0, 8)}-${outcome}`;
    const pos = this.positions.get(posId);
    if (!pos || pos.shares < sharesToSell - 1e-9) throw new Error("Not enough shares to sell");
    if (!Number.isFinite(sharesToSell) || sharesToSell <= 0) throw new Error("Shares must be positive");

    const quote = ammSell(this.qArr(m), m.b, i, sharesToSell);
    const proceedsBase = Math.max(0, Math.round(quote.proceeds * USDC_UNIT));

    m.q[outcome] = (m.q[outcome] ?? 0) - sharesToSell;
    const acct = this.ensureWallet(wallet);
    acct.balance += proceedsBase;
    m.volume += proceedsBase;

    const frac = sharesToSell / pos.shares;
    pos.costBasis = Math.round(pos.costBasis * (1 - frac));
    pos.shares -= sharesToSell;
    pos.updatedAt = nowSec();

    this.pushHistory(m);
    this.bump();
    return {
      shares: -sharesToSell,
      cost: -proceedsBase,
      avgPrice: quote.avgPrice,
      newBalance: acct.balance,
      prices: this.impliedFor(m),
    };
  }

  // ── settlement ─────────────────────────────────────────────────────────
  async settleMarket(marketId: string): Promise<SettleOutcome> {
    const market = this.markets.get(marketId);
    if (!market) return { ok: false, error: "Market not found", status: "open" };

    if (market.status === "settled" && market.settlementReceiptId) {
      return { ok: true, receipt: this.receipts.get(market.settlementReceiptId), status: "settled" };
    }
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
      return { ok: false, error: "Match is not final yet — settlement cannot proceed", status: market.status };
    }

    const cfg = getConfig();
    const predicate = market.predicate;
    if (!predicate) {
      // Micro-markets settle via settleMicroMarket, never here.
      return { ok: false, error: "Market has no predicate (micro-market)", status: market.status };
    }
    const statKey = predicate.statRefs[0];
    const statKey2 = predicate.statRefs.length > 1 ? predicate.statRefs[1] : undefined;
    const finalStats = this.statSource(fixture);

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
      validationStatus = cfg.settlementMode === "on_chain" ? "verified_onchain" : "verified_offchain";
    }

    const result = resolve(predicate, finalStats);

    // Redeem shares: winning shares pay 1 mock-USDC (USDC_UNIT) each.
    const positions = this.positionsForMarket(marketId);
    let winningShares = 0;
    let totalCostBasis = 0;
    let winners = 0;
    for (const p of positions) {
      totalCostBasis += p.costBasis;
      if (p.outcome === result.winningOutcome) {
        p.claimStatus = "won";
        p.payout = Math.round(p.shares * USDC_UNIT);
        winningShares += p.shares;
        winners++;
      } else {
        p.claimStatus = "lost";
        p.payout = 0;
      }
    }
    const winningRedemption = Math.round(winningShares * USDC_UNIT);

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
      settlementTx: cfg.settlementMode === "off_chain" ? fakeSig(`settle:${marketId}`) : undefined,
      winningOutcome: result.winningOutcome,
      payoutSummary: {
        totalPool: market.volume,
        winningPool: winningRedemption,
        losingPool: Math.max(0, totalCostBasis - winningRedemption),
        winners,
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

  async settleFixture(fixtureId: string): Promise<SettleOutcome[]> {
    const out: SettleOutcome[] = [];
    for (const m of this.marketsForFixture(fixtureId)) {
      if (m.status === "settlement_ready" || m.status === "proof_pending") {
        out.push(await this.settleMarket(m.marketId));
      }
    }
    return out;
  }

  // ── claim (redeem winning shares to balance) ───────────────────────────
  claim(positionId: string, wallet: string): { tx: string; payout: number } {
    const p = this.positions.get(positionId);
    if (!p) throw new Error("Position not found");
    if (p.wallet !== wallet) throw new Error("Position belongs to a different wallet");
    if (p.claimStatus === "lost") throw new Error("Losing position — nothing to redeem");
    if (p.claimStatus === "open") throw new Error("Market not settled yet");
    if (p.claimStatus === "claimed") throw new Error("Already redeemed");
    p.claimStatus = "claimed";
    const tx = fakeSig(`claim:${positionId}`);
    p.claimTx = tx;
    const acct = this.ensureWallet(wallet);
    acct.balance += p.payout ?? 0;
    this.bump();
    return { tx, payout: p.payout ?? 0 };
  }

  // ── live event reducer (drives dynamic micro-markets) ───────────────────
  //
  // Runs synchronously on Node's single event loop. Because buy()/sell() have no
  // await between their isTradable() check and the q-mutation, and this reducer
  // flips a market to `locked` BEFORE settling it and BEFORE opening any new one
  // — all in one JS turn — a trade can never interleave after the outcome is
  // known. Fed by replay (normalizeReplayEvent) or live SSE (normalizeLiveFrame).
  ingestEvent(ev: MatchEvent) {
    // PHASE 0 — dedupe / Seq monotonicity.
    const last = this.lastProcessedSeq.get(ev.fixtureId) ?? 0;
    if (ev.seq <= last) return;

    // PHASE 1 — apply match aggregates + fixed-slate status sweep (skip micros).
    this.applyAggregates(ev);

    // PHASE 2 — LOCK every open micro-market whose resolver just arrived.
    const lockedNow: Market[] = [];
    for (const m of this.marketsForFixture(ev.fixtureId)) {
      if (m.kind !== "micro" || m.status !== "live" || !m.micro) continue;
      const rule = triggerByName(m.micro.rule);
      if (rule && rule.shouldLock(ev, m)) {
        m.status = "locked";
        m.micro.lockSeq = ev.seq;
        lockedNow.push(m);
      }
    }

    // PHASE 3 — SETTLE the markets locked this turn (event-resolved).
    for (const m of lockedNow) {
      const rule = m.micro ? triggerByName(m.micro.rule) : undefined;
      const outcome = rule ? rule.resolve(ev, m) : "no";
      if (outcome) this.settleMicroMarket(m, outcome);
    }

    // PHASE 4 — OPEN new micro-markets (never leaves a just-resolved one open).
    const ctx = { recent: this.recentEvents.get(ev.fixtureId) ?? [] };
    for (const rule of TRIGGERS) {
      if (!rule.shouldOpen(ev, ctx)) continue;
      const active = this.marketsForFixture(ev.fixtureId).some(
        (m) => m.kind === "micro" && m.micro?.rule === rule.name && m.status !== "settled",
      );
      if (active) continue;
      const f = this.fixtures.get(ev.fixtureId);
      if (!f) continue;
      const micro = createMicroMarket(f, rule, ev, nowSec());
      this.markets.set(micro.marketId, micro);
    }

    // PHASE 5 — record history, advance watermark, one bump.
    const ring = this.recentEvents.get(ev.fixtureId) ?? [];
    ring.unshift(ev);
    if (ring.length > 14) ring.pop();
    this.recentEvents.set(ev.fixtureId, ring);
    this.lastProcessedSeq.set(ev.fixtureId, ev.seq);
    this.bump();
  }

  private applyAggregates(ev: MatchEvent) {
    const f = this.fixtures.get(ev.fixtureId);
    if (!f) return;
    const s = ev.stats;
    f.score = { home: s[1] ?? f.score.home, away: s[2] ?? f.score.away };
    f.yellowCards = { home: s[3] ?? f.yellowCards.home, away: s[4] ?? f.yellowCards.away };
    f.redCards = { home: s[5] ?? f.redCards.home, away: s[6] ?? f.redCards.away };
    f.corners = { home: s[7] ?? f.corners.home, away: s[8] ?? f.corners.away };
    f.minute = Math.round(ev.clockSec / 60);
    f.lastSeq = ev.seq;
    const gs = ev.gameState ?? (ev.statusId === 5 ? 5 : ev.statusId >= 1 ? 2 : 1);
    f.gameState = gs;
    f.gameStateLabel = gameStateLabel(gs);
    const final = isFinalGameState(gs);
    const live = gs >= 2 && !final;
    f.status = final ? "final" : live ? "live" : "open";
    for (const m of this.marketsForFixture(ev.fixtureId)) {
      if (m.kind === "micro" || m.status === "settled") continue; // micros own their lifecycle
      m.status = final ? "settlement_ready" : live ? "live" : "open";
    }
  }

  /** Settle a micro-market from the event outcome (no proof gate, no receipt). */
  private settleMicroMarket(market: Market, outcome: "yes" | "no") {
    if (market.status === "settled") return;
    for (const p of this.positionsForMarket(market.marketId)) {
      if (p.outcome === outcome) {
        p.claimStatus = "won";
        p.payout = Math.round(p.shares * USDC_UNIT);
      } else {
        p.claimStatus = "lost";
        p.payout = 0;
      }
    }
    market.status = "settled";
    market.winningOutcome = outcome;
    if (market.micro) market.micro.resolvedOutcome = outcome;
  }

  /** Backstop: lock+settle-NO any open micro whose window elapsed with no
   *  resolving event (quiet/paused feed). Only ever locks; never re-opens. */
  private sweepMicroDeadlines(fixtureId: string, currentClockSec: number) {
    for (const m of this.marketsForFixture(fixtureId)) {
      if (m.kind !== "micro" || m.status !== "live" || !m.micro) continue;
      if (currentClockSec >= m.micro.deadlineClockSec) {
        m.status = "locked";
        m.micro.lockSeq = -1;
        this.settleMicroMarket(m, "no");
      }
    }
  }

  // ── replay engine (historical / admin) ─────────────────────────────────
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
      if (m.kind === "micro" || m.status === "settled") continue;
      if (final) m.status = "settlement_ready";
      else if (live) m.status = "live";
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
      this.ingestEvent(normalizeReplayEvent(this.replay.activeFixtureId!, ev));
      this.replay.clock = Math.max(this.replay.clock, ev.minute);
      this.replay.cursor++;
      if (this.replay.cursor >= tl.length) {
        this.replay.finished = true;
        this.sweepMicroDeadlines(this.replay.activeFixtureId!, Number.MAX_SAFE_INTEGER);
      }
    }
    this.bump();
  }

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
    this.lastProcessedSeq.delete(fixtureId); // so a replay re-run re-mints micros
    this.recentEvents.delete(fixtureId);
    for (const m of this.marketsForFixture(fixtureId)) {
      if (m.kind === "micro") {
        this.markets.delete(m.marketId); // ephemeral — remove on rewind
        continue;
      }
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
    this.stopLivePump();
    this.liveClock.clear();
    this.p1IsHome.clear();
    if (this.livePollTimer) {
      clearInterval(this.livePollTimer);
      this.livePollTimer = null;
    }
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
    if (this.source.mode === "live") {
      this.fixtures.clear();
      this.markets.clear();
      this.positions.clear();
      this.receipts.clear();
      this.accounts.clear();
      this.settleErrors.clear();
      this.lastProcessedSeq.clear();
      this.recentEvents.clear();
      this.liveLoading = true;
      this.liveError = null;
      void this.loadLive();
    } else {
      this.seed();
    }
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
    const fixtureId = this.replay.activeFixtureId;
    this.replay.clock += this.replay.speed;
    let applied = false;
    while (this.replay.cursor < tl.length && tl[this.replay.cursor].minute <= this.replay.clock) {
      this.ingestEvent(normalizeReplayEvent(fixtureId, tl[this.replay.cursor]));
      this.replay.cursor++;
      applied = true;
    }
    // Backstop any open micro whose match-clock window has elapsed.
    this.sweepMicroDeadlines(fixtureId, this.replay.clock * 60);
    if (this.replay.cursor >= tl.length) {
      this.replay.finished = true;
      this.replay.playing = false;
      this.stopTimer();
      this.sweepMicroDeadlines(fixtureId, Number.MAX_SAFE_INTEGER);
      applied = true;
    }
    if (applied) this.bump();
  }
}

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
