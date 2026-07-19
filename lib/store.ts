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
import { createCustomPropMarket, createMarketsForFixture, createMicroMarket, applyOddsToMarkets } from "./markets";
import { createMacroMarkets } from "./macro";
import { normalizeLiveFrame, normalizeReplayEvent, TRIGGERS, triggerByName, redCardSide } from "./liveEngine";
import { resolve, VOID_OUTCOME, type CustomPropParams } from "./predicate";
import {
  XP,
  awardBadge,
  canUseStreakShield,
  dayKey,
  emptyProfile,
  hitRate,
  rankForXp,
  streakMultiplier,
  type PlayerProfile,
} from "./engagement";
import { gameStateLabel, isFinalGameState, isFinalScoreEvent, finalitySourceOf, type StatSource } from "./stats";
import { createTxlineSource, type TxlineSource, type NormalizedFixture, type ScoreState } from "./txline";
import { getEventHub, type StoreChange } from "./liveEvents";
import type { RuntimeId } from "./runtime";
import { MarketCurator, type CuratorDecision } from "./marketCurator";
import { getNewsMonitor } from "./newsSignals";
import { getExchangeRepository } from "./exchangeRepository";
import { getSeedFixture, SEED_FIXTURES, type ReplayEvent } from "./seed/fixtures";
import type {
  Fixture,
  KeeperTip,
  Market,
  MatchEvent,
  MatchPass,
  Parlay,
  ParlayLeg,
  Position,
  PriceJump,
  ReplayState,
  SentimentEvent,
  SettlementReceipt,
  Squad,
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

/** Non-explorer demo id for tips/parlays — never look like a Solana signature. */
function demoId(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return `demo:${h.toString(16)}:${seed.slice(0, 24)}`;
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

export interface ExchangeState {
  markets: Market[];
  positions: Position[];
  accounts: WalletAccount[];
  receipts: SettlementReceipt[];
}

export class Store {
  runtimeId: RuntimeId = "live";
  bootTime = nowSec();
  source: TxlineSource;
  fixtures = new Map<string, Fixture>();
  markets = new Map<string, Market>();
  positions = new Map<string, Position>();
  receipts = new Map<string, SettlementReceipt>();
  accounts = new Map<string, WalletAccount>();
  settleErrors = new Map<string, string>();
  // Engagement / hook layer
  profiles = new Map<string, PlayerProfile>();
  parlays = new Map<string, Parlay>();
  sentiment: SentimentEvent[] = [];
  matchPasses = new Map<string, MatchPass>(); // key: fixtureId:wallet
  squads = new Map<string, Squad>();
  keeperTips: KeeperTip[] = [];
  /** Wallet that last settled a market (for tip-the-keeper). */
  lastSettler = new Map<string, string>();
  /** Event-keyed price jumps for the volatility / trade tape. */
  priceJumps: PriceJump[] = [];
  version = 0;
  private eventBatchDepth = 0;
  private eventBatchChanged = false;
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
  /** Wall-clock of last upstream SSE frame (ms). */
  upstreamLastEventAt = 0;
  /** Active browser EventSource connections to /api/stream. */
  browserSseClients = 0;
  /** Replay Vault engine — exactly one historical cassette can be active. */
  judgeDemo = {
    active: false,
    fixtureId: null as string | null,
    playing: false,
    speed: DEFAULT_SPEED,
    cursor: 0,
    totalEvents: 0,
    ribbon: [] as string[],
    timer: null as NodeJS.Timeout | null,
  };
  // Cached Participant1IsHome per fixture (frames may omit it) + match-clock
  // estimate for the deadline sweep between events.
  private p1IsHome = new Map<string, boolean>();
  private liveClock = new Map<string, { clockSec: number; wallMs: number; running: boolean }>();
  // Short per-fixture history (most-recent first) so openers can read the play
  // (e.g. "was this free kick preceded by dangerous possession?").
  private recentEvents = new Map<string, MatchEvent[]>();
  private curator = new MarketCurator();
  private curatorDecisions = new Map<string, CuratorDecision>();
  private lastGraphNode = new Map<string, string>();

  replay = {
    activeFixtureId: null as string | null,
    playing: false,
    speed: DEFAULT_SPEED,
    clock: 0,
    cursor: 0,
    finished: false,
    timer: null as NodeJS.Timeout | null,
  };

  constructor({ bootstrap = true }: { bootstrap?: boolean } = {}) {
    this.source = createTxlineSource(this.bootTime);
    if (this.source.mode === "live" && bootstrap) {
      this.liveLoading = true;
      void this.ensureLive();
    } else if (this.source.mode !== "live") {
      this.seed();
    }
  }

  setRuntimeId(runtimeId: RuntimeId) {
    this.runtimeId = runtimeId;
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
  // High enough to cover the full 104-match tournament schedule.
  private static MAX_FINISHED = 120;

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
    // First-scorer tracking (snapshot path): only deducible when exactly one
    // side has scored so far. If both appear at once (poll gap / cold load of a
    // finished match) the order was never observed — leave undefined (voids).
    if (!f.firstScorer && f.score.home === 0 && f.score.away === 0) {
      if (s.score.home > 0 && s.score.away === 0) f.firstScorer = "home";
      else if (s.score.away > 0 && s.score.home === 0) f.firstScorer = "away";
    }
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
    const finished = s.statusFinal;
    // Do not invent finality without an observed FT status — past kickoff with no
    // live clock is "open/scheduled", not settlement-ready.

    f.gameState = finished ? 5 : live ? 2 : 1;
    f.gameStateLabel = gameStateLabel(f.gameState);
    f.status = finished ? "final" : live ? "live" : "open";
    f.minute = live ? s.minute : finished ? Math.max(s.minute, 90) : 0;
    if (finished && s.lastSeq >= 1) {
      f.finalSeq = s.lastSeq;
      f.finalPeriod = s.finalPeriod ?? (s.statusFinal ? 100 : undefined);
      f.finalitySource = s.finalitySource ?? "status_5";
    }
    for (const m of this.marketsForFixture(fixtureId)) {
      if (m.kind === "micro" || m.status === "settled") continue;
      // Only settlement_ready when we have a real final sequence.
      m.status =
        finished && f.finalSeq && f.finalSeq >= 1
          ? "settlement_ready"
          : live
            ? "live"
            : "open";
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
        this.p1IsHome.set(nf.fixtureId, nf.participant1IsHome);
        this.fixtures.set(fixture.fixtureId, fixture);
        const { markets } = createMarketsForFixture(fixture, this.bootTime);
        for (const m of markets) this.markets.set(m.marketId, m);
        // Best-effort StablePrice seed (non-blocking for schedule).
        void this.source.getOddsSnapshot?.(nf.fixtureId).then((odds) => {
          if (!odds) return;
          applyOddsToMarkets(markets, odds);
          this.bump();
        });
      }
      this.liveLoading = false;
      this.bump(); // schedule shows immediately; scores fill in next

      this.seedMacro();
      getNewsMonitor().start(() => this.listFixtures().filter((fixture) => fixture.fixtureId !== "tournament"));

      // Fetch scores for started/finished fixtures (bounded concurrency).
      await mapLimit(scoredCandidates, 6, async (nf) => {
        try {
          const s = await this.source.getScores(nf.fixtureId);
          if (s) this.applyLiveScore(nf.fixtureId, s);
        } catch {
          /* leave as scheduled */
        }
      });

      // Past kickoff with no score coverage: leave as open/scheduled — do NOT
      // invent finality or settlement_ready (TxLINE requires observed sequences).
      this.bump();
      this.startLivePoll();
      void getExchangeRepository().acquireIngestionLeadership().then((leader) => {
        if (leader) this.startLivePump();
      }).catch((error) => {
        this.liveError = error instanceof Error ? error.message : "ingestion leader unavailable";
      });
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
        this.upstreamLastEventAt = Date.now();
        const fixtureId = String(raw?.FixtureId ?? "");
        if (!this.fixtures.has(fixtureId)) return; // not a tracked fixture
        if (typeof raw?.Participant1IsHome === "boolean") {
          this.p1IsHome.set(fixtureId, raw.Participant1IsHome);
        }
        const mapping = typeof raw?.Participant1IsHome === "boolean"
          ? raw.Participant1IsHome
          : this.p1IsHome.get(fixtureId);
        if (typeof mapping !== "boolean") return;
        const ev = normalizeLiveFrame(fixtureId, raw, mapping);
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
    if (!this.streamStop) {
      void getExchangeRepository().acquireIngestionLeadership()
        .then((leader) => { if (leader) this.startLivePump(); })
        .catch((error) => { this.liveError = error instanceof Error ? error.message : "ingestion leader unavailable"; });
    }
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
    this.profiles.clear();
    this.parlays.clear();
    this.sentiment = [];
    this.matchPasses.clear();
    this.squads.clear();
    this.keeperTips = [];
    this.lastSettler.clear();
    this.priceJumps = [];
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
    this.seedMacro();
  }

  /** Tournament-level markets + a synthetic "tournament" fixture for DTO lookups. */
  private seedMacro() {
    if (!this.fixtures.has("tournament")) {
      this.fixtures.set("tournament", {
        fixtureId: "tournament",
        competitionId: 72,
        competition: "FIFA World Cup 2026",
        homeTeamId: 0,
        homeTeam: "World Cup",
        awayTeamId: 0,
        awayTeam: "Tournament",
        kickoffTime: this.bootTime + 60 * 86400,
        status: "open",
        txlineSource: this.source.mode,
        minute: 0,
        gameState: 1,
        gameStateLabel: "Tournament",
        score: { home: 0, away: 0 },
        corners: { home: 0, away: 0 },
        yellowCards: { home: 0, away: 0 },
        redCards: { home: 0, away: 0 },
        lastSeq: 0,
      });
    }
    for (const m of createMacroMarkets([...this.fixtures.values()].filter((f) => f.fixtureId !== "tournament"), this.bootTime)) {
      if (!this.markets.has(m.marketId)) this.markets.set(m.marketId, m);
    }
  }

  // ── pub/sub ──────────────────────────────────────────────────────────────
  subscribe(cb: (v: number) => void): () => void {
    this.subscribers.add(cb);
    return () => this.subscribers.delete(cb);
  }

  trackBrowserSse(delta: number) {
    this.browserSseClients = Math.max(0, this.browserSseClients + delta);
  }

  healthSnapshot() {
    const cfg = getConfig();
    const src = this.source.status();
    let cassette: {
      available: boolean;
      fixtureId?: string;
      schemaVersion?: number;
      hash?: string;
      vaultCount?: number;
    } = { available: false };
    try {
      const { mexicoEnglandCassetteMeta, listDemoCassettes } = require("./seed/cassettes") as typeof import("./seed/cassettes");
      const meta = mexicoEnglandCassetteMeta();
      if (meta) cassette = { available: true, ...meta, vaultCount: listDemoCassettes().length };
    } catch {
      cassette = { available: false };
    }
    const ready =
      this.source.mode === "replay"
        ? this.fixtures.size > 0
        : !this.liveLoading && this.fixtures.size > 0;
    return {
      ready,
      version: this.version,
      txline: {
        mode: src.mode,
        configured: src.configured,
        detail: src.detail,
        authOk: src.configured && !this.liveError,
        error: this.liveError,
      },
      upstreamSse: {
        connected: this.streamConnected,
        lastEventAt: this.upstreamLastEventAt || null,
      },
      browserSse: {
        clients: this.browserSseClients,
        connected: this.browserSseClients > 0,
      },
      cassette,
      settlement: {
        mode: cfg.settlementMode,
        keeperConfigured: !!cfg.solanaKeeperSecret,
        programId: cfg.fwmProgramId,
        cluster: cfg.solanaCluster,
      },
    };
  }

  private bump(change: StoreChange = { topic: "state" }) {
    this.version++;
    if (this.eventBatchDepth > 0) {
      this.eventBatchChanged = true;
      return;
    }
    getEventHub().publish(this.runtimeId, change);
    for (const cb of this.subscribers) {
      try {
        cb(this.version);
      } catch {
        /* ignore */
      }
    }
  }

  /** Reduce all replay frames in order, then publish one authoritative patch. */
  beginEventBatch() {
    this.eventBatchDepth++;
  }

  endEventBatch(change: StoreChange) {
    if (this.eventBatchDepth === 0) return;
    this.eventBatchDepth--;
    if (this.eventBatchDepth > 0 || !this.eventBatchChanged) return;
    this.eventBatchChanged = false;
    getEventHub().publish(this.runtimeId, change);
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
  recentEventsFor(fixtureId: string): MatchEvent[] {
    return [...(this.recentEvents.get(fixtureId) ?? [])].reverse();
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
    if (f.fixtureId === "tournament") return "upcoming";
    if ((f.finalSeq ?? 0) >= 1 || isFinalGameState(f.gameState) || f.status === "final") return "finished";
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
      firstScorer: fixture.firstScorer,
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

  quoteSell(marketId: string, outcome: string, shares: number) {
    const m = this.markets.get(marketId);
    if (!m) throw new Error("Market not found");
    const i = m.outcomes.findIndex((o) => o.id === outcome);
    if (i < 0) throw new Error("Unknown outcome");
    return ammSell(this.qArr(m), m.b, i, shares);
  }

  buy(marketId: string, wallet: string, outcome: string, budgetWhole: number): TradeResult {
    const m = this.markets.get(marketId);
    if (!m) throw new Error("Market not found");
    if (!this.isTradable(m)) throw new Error(`Market is ${m.status} — trading closed`);
    const i = m.outcomes.findIndex((o) => o.id === outcome);
    if (i < 0) throw new Error(`Unknown outcome "${outcome}"`);
    if (!Number.isFinite(budgetWhole) || budgetWhole <= 0) throw new Error("Amount must be positive");

    const acct = this.ensureWallet(wallet);
    let spendWhole = budgetWhole;
    let usedPassChip = false;

    // Match Pass: free Moment chips (ignore streak multiplier — chips are flat).
    if (m.kind === "micro") {
      const pass = this.matchPasses.get(`${m.fixtureId}:${wallet}`);
      if (pass && pass.chipsLeft > 0) {
        const chip = Math.min(pass.chipsLeft, budgetWhole);
        if (chip >= budgetWhole) {
          pass.chipsLeft -= budgetWhole;
          usedPassChip = true;
          spendWhole = 0;
        }
      }
      // Moment streak multiplier on paid stakes (opt-in — off by default for exchange demos).
      if (!usedPassChip && getConfig().streakBoostEnabled) {
        const prof = this.ensureProfile(wallet);
        const mult = streakMultiplier(prof.momentStreak);
        // Apply multiplier by increasing the budget the LMSR sees while charging the user the base.
        if (mult > 1) {
          const quoteBoosted = sharesForBudget(this.qArr(m), m.b, i, budgetWhole * mult);
          const costBase = Math.round(budgetWhole * USDC_UNIT);
          if (acct.balance < costBase) throw new Error("Insufficient mock-USDC balance");
          m.q[outcome] = (m.q[outcome] ?? 0) + quoteBoosted.shares;
          acct.balance -= costBase;
          m.tradedVolume = (m.tradedVolume ?? 0) + costBase;
          m.volume = m.tradedVolume;
          this.upsertPosition(m, wallet, outcome, quoteBoosted.shares, costBase);
          this.pushHistory(m);
          m.revision = (m.revision ?? 0) + 1;
          this.onTradeEngagement(wallet, m, outcome, budgetWhole);
          this.bump({ topic: "trade", fixtureId: m.fixtureId, marketId: m.marketId, walletId: wallet, material: true });
          return {
            shares: quoteBoosted.shares,
            cost: costBase,
            avgPrice: quoteBoosted.avgPrice,
            newBalance: acct.balance,
            prices: this.impliedFor(m),
          };
        }
      }
    }

    const budgetBase = usedPassChip ? 0 : Math.round(spendWhole * USDC_UNIT);
    if (!usedPassChip && acct.balance < budgetBase) throw new Error("Insufficient mock-USDC balance");

    const quote = sharesForBudget(this.qArr(m), m.b, i, budgetWhole);
    const costBase = usedPassChip ? 0 : Math.min(budgetBase, Math.round(quote.cost * USDC_UNIT));

    m.q[outcome] = (m.q[outcome] ?? 0) + quote.shares;
    if (!usedPassChip) acct.balance -= costBase;
    const traded = usedPassChip ? Math.round(budgetWhole * USDC_UNIT) : costBase;
    m.tradedVolume = (m.tradedVolume ?? 0) + traded;
    m.volume = m.tradedVolume;

    this.upsertPosition(m, wallet, outcome, quote.shares, costBase || Math.round(budgetWhole * USDC_UNIT * 0.01));
    this.pushHistory(m);
    m.revision = (m.revision ?? 0) + 1;
    this.onTradeEngagement(wallet, m, outcome, budgetWhole);
    this.bump({ topic: "trade", fixtureId: m.fixtureId, marketId: m.marketId, walletId: wallet, material: true });
    return {
      shares: quote.shares,
      cost: costBase,
      avgPrice: quote.avgPrice,
      newBalance: acct.balance,
      prices: this.impliedFor(m),
    };
  }

  private upsertPosition(m: Market, wallet: string, outcome: string, shares: number, costBase: number) {
    const posId = `pos-${m.marketId}-${wallet.slice(0, 8)}-${outcome}`;
    let pos = this.positions.get(posId);
    if (!pos) {
      pos = {
        positionId: posId,
        marketId: m.marketId,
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
    pos.shares += shares;
    pos.costBasis += costBase;
    pos.updatedAt = nowSec();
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
    m.tradedVolume = (m.tradedVolume ?? 0) + proceedsBase;
    m.volume = m.tradedVolume;

    const frac = sharesToSell / pos.shares;
    pos.costBasis = Math.round(pos.costBasis * (1 - frac));
    pos.shares -= sharesToSell;
    pos.updatedAt = nowSec();

    this.pushHistory(m);
    m.revision = (m.revision ?? 0) + 1;
    this.bump({ topic: "trade", fixtureId: m.fixtureId, marketId: m.marketId, walletId: wallet, material: true });
    return {
      shares: -sharesToSell,
      cost: -proceedsBase,
      avgPrice: quote.avgPrice,
      newBalance: acct.balance,
      prices: this.impliedFor(m),
    };
  }

  /** Durable exchange snapshot. Timers, source clients, and subscribers stay outside this seam. */
  exportExchangeState(): ExchangeState {
    return structuredClone({
      markets: [...this.markets.values()],
      positions: [...this.positions.values()],
      accounts: [...this.accounts.values()],
      receipts: [...this.receipts.values()],
    });
  }

  /** Merge a durable snapshot over freshly loaded fixture definitions. */
  importExchangeState(state: ExchangeState) {
    for (const saved of state.markets ?? []) {
      const current = this.markets.get(saved.marketId);
      if (current) {
        current.q = structuredClone(saved.q);
        current.tradedVolume = saved.tradedVolume;
        current.volume = saved.tradedVolume;
        current.priceHistory = structuredClone(saved.priceHistory);
        current.revision = saved.revision ?? 0;
        if (saved.status === "settled") {
          current.status = "settled";
          current.winningOutcome = saved.winningOutcome;
          current.settlementReceiptId = saved.settlementReceiptId;
        }
      }
    }
    this.positions = new Map((state.positions ?? []).map((position) => [position.positionId, structuredClone(position)]));
    this.accounts = new Map((state.accounts ?? []).map((account) => [account.wallet, structuredClone(account)]));
    this.receipts = new Map((state.receipts ?? []).map((receipt) => [receipt.receiptId, structuredClone(receipt)]));
  }

  // ── custom props (user-authored parametric markets / insurance) ─────────
  createCustomProp(
    fixtureId: string,
    wallet: string,
    params: CustomPropParams,
    opts: { side?: "yes" | "no"; stake?: number } = {},
  ): { market: Market; trade?: TradeResult } {
    const fixture = this.fixtures.get(fixtureId);
    if (!fixture) throw new Error("Fixture not found");
    if (isFinalGameState(fixture.gameState) || fixture.status === "final") {
      throw new Error("Match is already final — props must be created before full time");
    }
    const market = createCustomPropMarket(fixture, params, wallet, nowSec());
    if (this.markets.has(market.marketId)) {
      throw new Error("You already created an identical prop for this match");
    }
    // Mirror fixture state so in-play props are tradable immediately.
    market.status = this.fixtureCategory(fixture) === "live" ? "live" : "open";
    this.markets.set(market.marketId, market);
    let trade: TradeResult | undefined;
    if (opts.stake && opts.stake > 0) {
      try {
        trade = this.buy(market.marketId, wallet, opts.side ?? "yes", opts.stake);
      } catch (e) {
        this.markets.delete(market.marketId); // roll back an unfunded policy
        throw e;
      }
    }
    this.bump();
    return { market, trade };
  }

  listCustomMarkets(): Market[] {
    return [...this.markets.values()]
      .filter((m) => m.kind === "custom")
      .sort((a, b) => b.createdAt - a.createdAt);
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
    if (!isFinalGameState(fixture.gameState) && fixture.status !== "final") {
      return { ok: false, error: "Match is not final yet — settlement cannot proceed", status: market.status };
    }
    // TxLINE requires an observed, non-synthetic final sequence.
    if (!fixture.finalSeq || fixture.finalSeq < 1 || fixture.finalitySource === "synthetic") {
      return {
        ok: false,
        error: "No observed finalisation sequence — waiting for game_finalised / status 5 / period 100",
        status: market.status,
      };
    }

    const cfg = getConfig();
    const predicate = market.predicate;
    if (!predicate) {
      return { ok: false, error: "Market has no predicate (micro-market)", status: market.status };
    }
    const statKey = predicate.statRefs[0];
    const statKey2 = predicate.statRefs.length > 1 ? predicate.statRefs[1] : undefined;
    const finalStats = this.statSource(fixture);

    let proof;
    try {
      proof = await this.source.getStatValidation({
        fixtureId: fixture.fixtureId,
        seq: fixture.finalSeq,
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

    let verificationState: SettlementReceipt["verificationState"] = "unverified";
    let settlementTx: string | undefined;
    let validationTx: string | undefined;
    let explorerUrl: string | undefined;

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
      verificationState = "replay_merkle_ok";
    } else {
      // Live/historical proof fetched — not on-chain verified until CPI succeeds.
      verificationState = "live_proof_fetched";
    }

    const result = resolve(predicate, finalStats);

    const isVoid = result.winningOutcome === VOID_OUTCOME;
    const positions = this.positionsForMarket(marketId);
    let winningShares = 0;
    let totalCostBasis = 0;
    let winners = 0;
    let refunded = 0;
    for (const p of positions) {
      totalCostBasis += p.costBasis;
      if (isVoid) {
        p.claimStatus = "won";
        p.payout = p.costBasis;
        refunded += p.costBasis;
        winners++;
      } else if (p.outcome === result.winningOutcome) {
        p.claimStatus = "won";
        p.payout = Math.round(p.shares * USDC_UNIT);
        winningShares += p.shares;
        winners++;
      } else {
        p.claimStatus = "lost";
        p.payout = 0;
      }
    }
    const winningRedemption = isVoid ? refunded : Math.round(winningShares * USDC_UNIT);

    if (cfg.settlementMode === "on_chain" && proof.source !== "replay" && !isVoid) {
      try {
        const { submitVerifiedSettle } = await import("./solana/settle");
        const winningIdx = Math.max(
          0,
          market.outcomes.findIndex((o) => o.id === result.winningOutcome),
        );
        const chain = await submitVerifiedSettle({
          marketId,
          fixtureId: fixture.fixtureId,
          predicate,
          outcomes: market.outcomes,
          winningOutcomeIndex: winningIdx,
          numOutcomes: market.outcomes.length,
          validation: proof.validation,
          lockTime: market.lockTime,
          requirePreProvisioned: true,
        });
        if (chain.ok && chain.settlementTx) {
          settlementTx = chain.settlementTx;
          validationTx = chain.settlementTx;
          verificationState = "onchain_cpi_ok";
          explorerUrl = `https://explorer.solana.com/tx/${chain.settlementTx}?cluster=${cfg.solanaCluster}`;
        } else if (!chain.skipped) {
          this.settleErrors.set(marketId, `On-chain CPI: ${chain.error ?? "failed"}`);
          verificationState = "live_proof_fetched";
        } else {
          verificationState = "live_proof_fetched";
          if (chain.error) this.settleErrors.set(marketId, `On-chain skipped: ${chain.error}`);
        }
      } catch (e: any) {
        verificationState = "live_proof_fetched";
        this.settleErrors.set(marketId, `On-chain CPI error: ${e?.message ?? e}`);
      }
    }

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
      proofSource: proof.source === "live" ? "live" : proof.source === "historical" ? "historical" : "replay",
      validation: proof.validation,
      merkleRoot: proof.mainRoot,
      rootAnchored: proof.anchored && verificationState === "onchain_cpi_ok" ? true : proof.anchored && proof.source !== "replay",
      verificationState,
      validationStatus: verificationState,
      validationTx,
      settlementTx,
      explorerUrl,
      winningOutcome: result.winningOutcome,
      payoutSummary: {
        totalPool: market.tradedVolume ?? market.volume,
        winningPool: winningRedemption,
        losingPool: Math.max(0, totalCostBasis - winningRedemption),
        winners,
      },
      createdAt: nowSec(),
      appVersion: APP_VERSION,
    };
    // rootAnchored means "root is from Txoracle API" — never imply CPI from root alone.
    if (verificationState !== "onchain_cpi_ok") {
      // Keep rootAnchored as API-origin truth but UI must not say "verified on-chain".
    }
    this.receipts.set(receiptId, receipt);

    market.status = "settled";
    market.winningOutcome = result.winningOutcome;
    market.settlementReceiptId = receiptId;
    if (verificationState === "onchain_cpi_ok") this.settleErrors.delete(marketId);
    this.reconcileParlaysForMarket(marketId);
    this.bump({ topic: "proof", fixtureId: fixture.fixtureId, marketId: market.marketId, material: true });
    return { ok: true, receipt, status: "settled" };
  }

  /** Record which wallet triggered settlement (for tip-the-keeper). */
  noteSettler(marketId: string, wallet: string) {
    if (wallet) this.lastSettler.set(marketId, wallet);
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
    const tx = demoId(`claim:${positionId}`);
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

    // Snapshot meso prices before aggregates so we can emit a volatility tape.
    const beforePrices = new Map<string, Record<string, number>>();
    for (const m of this.marketsForFixture(ev.fixtureId)) {
      if (m.kind === "micro" || m.status === "settled") continue;
      beforePrices.set(m.marketId, this.impliedFor(m));
    }

    // PHASE 1 — apply match aggregates + fixed-slate status sweep (skip micros).
    this.applyAggregates(ev);

    // PHASE 1b — exchange books move only through persisted fills. TxLINE
    // updates match truth and reference context; it never fabricates a trade.
    this.markImpossibleBranches(ev.fixtureId);
    this.recordPriceJumps(ev, beforePrices);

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

    // PHASE 3 — SETTLE the markets locked this turn (event-resolved / streaming settle).
    const settledParents: Market[] = [];
    for (const m of lockedNow) {
      const rule = m.micro ? triggerByName(m.micro.rule) : undefined;
      const outcome = rule ? rule.resolve(ev, m) : "no";
      if (outcome) {
        this.settleMicroMarket(m, outcome);
        settledParents.push(m);
      }
    }

    // PHASE 4 — OPEN new micro-markets (never leaves a just-resolved one open).
    const ctx = { recent: this.recentEvents.get(ev.fixtureId) ?? [] };
    const fixture = this.fixtures.get(ev.fixtureId);
    const activeRuleNames = this.marketsForFixture(ev.fixtureId)
      .filter((market) => market.kind === "micro" && market.status !== "settled" && market.micro)
      .map((market) => market.micro!.rule);
    const statSample = [ev, ...ctx.recent].find((sample) =>
      [1, 2, 3, 4, 5, 6, 7, 8].some((key) => sample.stats[key] !== undefined),
    );
    // Goals 1/2 are the minimum authoritative coverage for every catalog rule;
    // optional card/corner keys raise context richness but do not block it.
    const coverage = statSample
      ? (statSample.stats[1] !== undefined && statSample.stats[2] !== undefined
        ? 1
        : [1, 2, 3, 4, 5, 6, 7, 8].filter((key) => statSample.stats[key] !== undefined).length / 8)
      : 0;
    const decision = fixture ? this.curator.decide({
      fixture,
      event: ev,
      recent: ctx.recent,
      activeRuleNames,
      coverage,
      news: getNewsMonitor().signalsForFixture(fixture),
    }) : null;
    if (decision) this.curatorDecisions.set(ev.fixtureId, decision);
    const allowedRules = new Map((decision?.openNow ?? []).map((candidate) => [candidate.ruleName, candidate]));
    for (const rule of TRIGGERS) {
      const candidate = allowedRules.get(rule.name);
      if (!candidate || !rule.shouldOpen(ev, ctx)) continue;
      const active = this.marketsForFixture(ev.fixtureId).some(
        (m) => m.kind === "micro" && m.micro?.rule === rule.name && m.status !== "settled",
      );
      if (active) continue;
      const f = this.fixtures.get(ev.fixtureId);
      if (!f) continue;
      const priorParentId = this.lastGraphNode.get(ev.fixtureId);
      const parent = settledParents.find((market) => market.micro?.rule === rule.name)
        ?? settledParents[0]
        ?? (priorParentId ? this.markets.get(priorParentId) : undefined)
        ?? this.marketsForFixture(ev.fixtureId).find((market) => market.template === "match_result");
      const adjustedRule = candidate.newsPriorAdjustment
        ? { ...rule, prior: Math.max(0.05, Math.min(0.95, rule.prior + candidate.newsPriorAdjustment)) }
        : rule;
      const micro = createMicroMarket(f, adjustedRule, ev, nowSec(), {
        parentMarketId: parent?.marketId,
        spawnedByEvent: `${ev.action || "event"}@${ev.seq}`,
      });
      // Red-card side may be inferred from stats rather than Action.Participant.
      if (rule.name === "red_card_reaction" && micro.micro) {
        const side = redCardSide(ev, ctx.recent);
        if (side) {
          micro.micro.participant = side;
          const team = side === 2 ? f.awayTeam : f.homeTeam;
          micro.title = rule.banner(team);
        }
      }
      if (candidate.newsPriorAdjustment) {
        micro.pricingSource = "news_adjusted";
        micro.referencePrices = { yes: adjustedRule.prior, no: 1 - adjustedRule.prior };
      }
      this.markets.set(micro.marketId, micro);
      this.lastGraphNode.set(ev.fixtureId, micro.marketId);
    }

    // PHASE 5 — record history, advance watermark, one bump.
    const ring = this.recentEvents.get(ev.fixtureId) ?? [];
    ring.unshift(ev);
    if (ring.length > 256) ring.pop();
    this.recentEvents.set(ev.fixtureId, ring);
    this.lastProcessedSeq.set(ev.fixtureId, ev.seq);
    const materialActions = new Set(["goal", "penalty", "var", "var_end", "red_card", "sending_off", "yellow_card", "corner", "halftime_finalised", "game_finalised"]);
    const topologyChanged = isFinalScoreEvent(ev)
      || lockedNow.length > 0
      || this.marketsForFixture(ev.fixtureId).some((market) => market.micro?.openedSeq === ev.seq);
    this.bump({
      topic: topologyChanged ? "graph" : "scoreboard",
      fixtureId: ev.fixtureId,
      seq: ev.seq,
      material: topologyChanged || materialActions.has(ev.action),
    });
    void getExchangeRepository().recordEvent(this, this.runtimeId, ev).catch(() => undefined);
  }

  /** Dim branches that reality has eliminated. */
  private markImpossibleBranches(fixtureId: string) {
    const f = this.fixtures.get(fixtureId);
    if (!f) return;
    const scored = f.score.home + f.score.away > 0;
    for (const m of this.marketsForFixture(fixtureId)) {
      if (m.template === "first_to_score" && scored && m.status !== "settled") {
        // "none" is dead; market still tradable on home/away but flag for UI.
        m.impossible = false; // keep tradable — only annotate via tape
      }
      // 0-0 draw conviction collapses after a goal — we don't kill the market,
      // graph UI dims the draw outcome via prices.
    }
  }

  private recordPriceJumps(ev: MatchEvent, before: Map<string, Record<string, number>>) {
    const f = this.fixtures.get(ev.fixtureId);
    if (!f) return;
    const eventLabel =
      ev.action === "goal"
        ? `Goal @ ${Math.round(ev.clockSec / 60)}'`
        : ev.action === "penalty"
          ? `Penalty @ ${Math.round(ev.clockSec / 60)}'`
          : ev.action === "corner"
            ? `Corner @ ${Math.round(ev.clockSec / 60)}'`
            : ev.action === "red_card" || ev.action === "sending_off"
              ? `Red card @ ${Math.round(ev.clockSec / 60)}'`
              : ev.action === "var"
                ? `VAR @ ${Math.round(ev.clockSec / 60)}'`
                : `${ev.action || "update"} @ ${Math.round(ev.clockSec / 60)}'`;

    for (const m of this.marketsForFixture(ev.fixtureId)) {
      const prev = before.get(m.marketId);
      if (!prev) continue;
      const now = this.impliedFor(m);
      let bestId = "";
      let bestDelta = 0;
      for (const o of m.outcomes) {
        const d = Math.abs((now[o.id] ?? 0) - (prev[o.id] ?? 0));
        if (d > bestDelta) {
          bestDelta = d;
          bestId = o.id;
        }
      }
      if (bestDelta < 0.03 || !bestId) continue;
      this.priceJumps.unshift({
        id: `pj-${ev.fixtureId}-${ev.seq}-${m.marketId}`,
        fixtureId: ev.fixtureId,
        marketId: m.marketId,
        marketTitle: m.title,
        outcome: bestId,
        from: prev[bestId] ?? 0,
        to: now[bestId] ?? 0,
        eventLabel,
        minute: Math.round(ev.clockSec / 60),
        ts: nowSec(),
      });
    }
    if (this.priceJumps.length > 80) this.priceJumps.length = 80;
  }

  priceJumpsFor(fixtureId: string): PriceJump[] {
    return this.priceJumps.filter((j) => j.fixtureId === fixtureId).slice(0, 24);
  }

  curatorDecisionFor(fixtureId: string) {
    return this.curatorDecisions.get(fixtureId);
  }

  private applyAggregates(ev: MatchEvent) {
    const f = this.fixtures.get(ev.fixtureId);
    if (!f) return;
    const s = ev.stats;
    const newScore = { home: s[1] ?? f.score.home, away: s[2] ?? f.score.away };
    // First-scorer tracking (event path): the first goal seen on the stream.
    if (!f.firstScorer && f.score.home === 0 && f.score.away === 0) {
      if (newScore.home > 0 && newScore.away === 0) f.firstScorer = "home";
      else if (newScore.away > 0 && newScore.home === 0) f.firstScorer = "away";
    }
    f.score = newScore;
    f.yellowCards = { home: s[3] ?? f.yellowCards.home, away: s[4] ?? f.yellowCards.away };
    f.redCards = { home: s[5] ?? f.redCards.home, away: s[6] ?? f.redCards.away };
    f.corners = { home: s[7] ?? f.corners.home, away: s[8] ?? f.corners.away };
    f.minute = Math.round(ev.clockSec / 60);
    f.lastSeq = ev.seq;
    const finalEv = isFinalScoreEvent(ev);
    const gs = finalEv
      ? ev.gameState && isFinalGameState(ev.gameState)
        ? ev.gameState
        : 5
      : (ev.gameState ?? (ev.statusId >= 1 && ev.statusId < 5 ? 2 : 1));
    f.gameState = gs;
    f.gameStateLabel = gameStateLabel(gs);
    const final = finalEv || isFinalGameState(gs);
    if (final && ev.seq >= 1) {
      f.finalSeq = ev.seq;
      f.finalPeriod = (ev as any).period ?? (ev.statusId === 100 ? 100 : ev.statusId === 5 ? 0 : undefined);
      f.finalitySource = finalitySourceOf(ev) ?? (this.source.mode === "replay" ? "replay" : "status_5");
    }
    const live = gs >= 2 && !final;
    f.status = final ? "final" : live ? "live" : "open";
    for (const m of this.marketsForFixture(ev.fixtureId)) {
      if (m.kind === "micro" || m.status === "settled") continue;
      m.status = final && f.finalSeq && f.finalSeq >= 1 ? "settlement_ready" : live ? "live" : "open";
    }
  }

  /** Settle a micro-market from the event outcome (no proof gate, no receipt). */
  private settleMicroMarket(market: Market, outcome: "yes" | "no") {
    if (market.status === "settled") return;
    for (const p of this.positionsForMarket(market.marketId)) {
      if (p.outcome === outcome) {
        p.claimStatus = "won";
        p.payout = Math.round(p.shares * USDC_UNIT);
        this.onMomentResolved(p.wallet, true);
      } else {
        p.claimStatus = "lost";
        p.payout = 0;
        this.onMomentResolved(p.wallet, false);
      }
    }
    market.status = "settled";
    market.winningOutcome = outcome;
    if (market.micro) market.micro.resolvedOutcome = outcome;
    this.reconcileParlaysForMarket(market.marketId);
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

  // ── engagement: profiles, streaks, quests, parlays, sentiment, squads ───

  ensureProfile(wallet: string): PlayerProfile {
    let p = this.profiles.get(wallet);
    if (!p) {
      p = emptyProfile(wallet, nowSec());
      this.profiles.set(wallet, p);
    }
    // Daily login drip (once per UTC day).
    const today = dayKey(nowSec());
    if (p.lastLoginDay !== today) {
      p.lastLoginDay = today;
      p.xp += XP.DAILY_LOGIN;
      if (p.questDay !== today) {
        p.questDay = today;
        p.questMesoDone = false;
        p.questMicroDone = false;
        p.questClaimed = false;
      }
      p.updatedAt = nowSec();
    }
    return p;
  }

  private addXp(wallet: string, amount: number) {
    const p = this.ensureProfile(wallet);
    p.xp += amount;
    p.updatedAt = nowSec();
    if (p.xp >= 200) awardBadge(p, "caller");
    if (p.xp >= 750) awardBadge(p, "whistler");
    if (p.momentWins >= 10) awardBadge(p, "moment_hunter");
    if (p.bestMomentStreak >= 5) awardBadge(p, "on_fire");
    if (p.parlayWins >= 3) awardBadge(p, "parlay_king");
  }

  private pushSentiment(ev: Omit<SentimentEvent, "id" | "ts">) {
    const entry: SentimentEvent = {
      ...ev,
      id: `sent-${nowSec()}-${Math.random().toString(36).slice(2, 7)}`,
      ts: nowSec(),
    };
    this.sentiment.unshift(entry);
    if (this.sentiment.length > 80) this.sentiment.length = 80;
  }

  private onTradeEngagement(wallet: string, m: Market, outcome: string, amountWhole: number) {
    const p = this.ensureProfile(wallet);
    const today = dayKey(nowSec());
    if (p.questDay !== today) {
      p.questDay = today;
      p.questMesoDone = false;
      p.questMicroDone = false;
      p.questClaimed = false;
    }
    const label = m.outcomes.find((o) => o.id === outcome)?.label ?? outcome;
    if (m.kind === "micro") {
      this.addXp(wallet, XP.TRADE_MICRO);
      p.questMicroDone = true;
      this.pushSentiment({
        fixtureId: m.fixtureId,
        marketId: m.marketId,
        kind: "micro",
        outcome,
        label: `${m.title}: ${label}`,
        amount: amountWhole,
        walletShort: wallet.slice(0, 4),
      });
    } else if (m.kind === "macro") {
      this.addXp(wallet, XP.MACRO_TRADE);
      this.pushSentiment({
        fixtureId: m.fixtureId,
        marketId: m.marketId,
        kind: "macro",
        outcome,
        label: `${m.title}: ${label}`,
        amount: amountWhole,
        walletShort: wallet.slice(0, 4),
      });
    } else {
      this.addXp(wallet, XP.TRADE_MESO);
      p.mesoTrades++;
      p.questMesoDone = true;
      this.pushSentiment({
        fixtureId: m.fixtureId,
        marketId: m.marketId,
        kind: "meso",
        outcome,
        label: `${m.title}: ${label}`,
        amount: amountWhole,
        walletShort: wallet.slice(0, 4),
      });
    }
    // Auto-claim kickoff quest when both done.
    if (p.questMesoDone && p.questMicroDone && !p.questClaimed) {
      p.questClaimed = true;
      this.addXp(wallet, XP.QUEST_KICKOFF);
      awardBadge(p, "kickoff_quest");
    }
  }

  private onMomentResolved(wallet: string, won: boolean) {
    const p = this.ensureProfile(wallet);
    if (won) {
      p.momentWins++;
      p.momentStreak++;
      if (p.momentStreak > p.bestMomentStreak) p.bestMomentStreak = p.momentStreak;
      this.addXp(wallet, XP.MOMENT_WIN);
    } else {
      p.momentLosses++;
      this.addXp(wallet, XP.MOMENT_LOSS);
      if (p.momentStreak > 0 && canUseStreakShield(p, nowSec())) {
        p.streakShieldUsedAt = nowSec();
        // shield: streak preserved
      } else {
        p.momentStreak = 0;
      }
    }
    p.updatedAt = nowSec();
  }

  useStreakShield(wallet: string): PlayerProfile {
    const p = this.ensureProfile(wallet);
    if (!canUseStreakShield(p, nowSec())) throw new Error("Streak shield already used this week");
    if (p.momentStreak === 0) throw new Error("No active streak to shield");
    p.streakShieldUsedAt = nowSec();
    p.updatedAt = nowSec();
    this.bump();
    return p;
  }

  profileDTO(wallet: string) {
    const p = this.ensureProfile(wallet);
    const rank = rankForXp(p.xp);
    return {
      ...p,
      rank: rank.id,
      rankLabel: rank.label,
      nextRankAt: rank.nextAt,
      streakMultiplier: streakMultiplier(p.momentStreak),
      momentHitRate: hitRate(p.momentWins, p.momentLosses),
      shieldAvailable: canUseStreakShield(p, nowSec()),
      quest: {
        day: p.questDay,
        meso: p.questMesoDone,
        micro: p.questMicroDone,
        claimed: p.questClaimed,
      },
    };
  }

  whistleboard(limit = 20) {
    return [...this.profiles.values()]
      .map((p) => ({
        wallet: p.wallet,
        walletShort: `${p.wallet.slice(0, 4)}…${p.wallet.slice(-4)}`,
        xp: p.xp,
        rank: rankForXp(p.xp).label,
        momentStreak: p.momentStreak,
        bestMomentStreak: p.bestMomentStreak,
        momentHitRate: hitRate(p.momentWins, p.momentLosses),
        momentWins: p.momentWins,
        mesoTrades: p.mesoTrades,
        parlayWins: p.parlayWins,
        badges: p.badges,
        streakMultiplier: streakMultiplier(p.momentStreak),
      }))
      .sort((a, b) => b.xp - a.xp || b.momentHitRate - a.momentHitRate)
      .slice(0, limit);
  }

  // ── parlays ────────────────────────────────────────────────────────────
  createParlay(
    wallet: string,
    fixtureId: string,
    legs: { marketId: string; outcome: string }[],
    stakeWhole: number,
  ): Parlay {
    if (legs.length < 2 || legs.length > 4) throw new Error("Parlay needs 2–4 legs");
    if (!Number.isFinite(stakeWhole) || stakeWhole <= 0) throw new Error("Stake must be positive");
    const fixture = this.fixtures.get(fixtureId);
    if (!fixture) throw new Error("Fixture not found");

    const built: ParlayLeg[] = [];
    let combined = 1;
    for (const leg of legs) {
      const m = this.markets.get(leg.marketId);
      if (!m) throw new Error(`Market ${leg.marketId} not found`);
      if (m.fixtureId !== fixtureId) throw new Error("All legs must be from the same match");
      if (!this.isTradable(m)) throw new Error(`Market ${m.title} is ${m.status}`);
      const price = this.impliedFor(m)[leg.outcome];
      if (price == null) throw new Error(`Unknown outcome on ${m.title}`);
      const label = m.outcomes.find((o) => o.id === leg.outcome)?.label ?? leg.outcome;
      built.push({
        marketId: leg.marketId,
        outcome: leg.outcome,
        label: `${m.title}: ${label}`,
        entryPrice: price,
      });
      combined *= price;
    }
    combined = Math.max(0.01, Math.min(0.95, combined));
    const stake = Math.round(stakeWhole * USDC_UNIT);
    const acct = this.ensureWallet(wallet);
    if (acct.balance < stake) throw new Error("Insufficient mock-USDC balance");
    acct.balance -= stake;

    const parlayId = `parlay-${fixtureId}-${wallet.slice(0, 6)}-${nowSec()}`;
    const potentialPayout = Math.round(stake / combined);
    const parlay: Parlay = {
      parlayId,
      wallet,
      fixtureId,
      legs: built,
      stake,
      combinedPrice: combined,
      potentialPayout,
      status: "open",
      createdAt: nowSec(),
    };
    this.parlays.set(parlayId, parlay);
    this.addXp(wallet, XP.PARLAY_PLACE);
    this.pushSentiment({
      fixtureId,
      marketId: parlayId,
      kind: "parlay",
      outcome: "parlay",
      label: `${built.length}-leg parlay @ ${(combined * 100).toFixed(0)}¢`,
      amount: stakeWhole,
      walletShort: wallet.slice(0, 4),
    });
    this.bump();
    return parlay;
  }

  private reconcileParlaysForMarket(marketId: string) {
    for (const p of this.parlays.values()) {
      if (p.status !== "open") continue;
      if (!p.legs.some((l) => l.marketId === marketId)) continue;
      let allSettled = true;
      let won = true;
      for (const leg of p.legs) {
        const m = this.markets.get(leg.marketId);
        if (!m || m.status !== "settled") {
          allSettled = false;
          break;
        }
        if (m.winningOutcome === "void") {
          // void leg → void whole parlay (refund)
          p.status = "void";
          p.settledAt = nowSec();
          const acct = this.ensureWallet(p.wallet);
          acct.balance += p.stake;
          break;
        }
        if (m.winningOutcome !== leg.outcome) won = false;
      }
      if (p.status === "void") continue;
      if (!allSettled) continue;
      p.status = won ? "won" : "lost";
      p.settledAt = nowSec();
      if (won) {
        this.addXp(p.wallet, XP.PARLAY_WIN);
        const prof = this.ensureProfile(p.wallet);
        prof.parlayWins++;
      }
    }
  }

  claimParlay(parlayId: string, wallet: string): { payout: number; tx: string } {
    const p = this.parlays.get(parlayId);
    if (!p) throw new Error("Parlay not found");
    if (p.wallet !== wallet) throw new Error("Not your parlay");
    if (p.status === "claimed") throw new Error("Already claimed");
    if (p.status === "lost") throw new Error("Parlay lost");
    if (p.status === "open") throw new Error("Parlay still open");
    if (p.status === "void") throw new Error("Already refunded");
    const payout = p.potentialPayout;
    p.status = "claimed";
    p.claimTx = demoId(`parlay:${parlayId}`);
    this.ensureWallet(wallet).balance += payout;
    this.bump();
    return { payout, tx: p.claimTx };
  }

  parlaysForWallet(wallet: string): Parlay[] {
    return [...this.parlays.values()]
      .filter((p) => p.wallet === wallet)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  // ── match pass ─────────────────────────────────────────────────────────
  buyMatchPass(fixtureId: string, wallet: string): MatchPass {
    const f = this.fixtures.get(fixtureId);
    if (!f) throw new Error("Fixture not found");
    if (f.fixtureId === "tournament") throw new Error("Match Pass is for live fixtures");
    const key = `${fixtureId}:${wallet}`;
    if (this.matchPasses.has(key)) throw new Error("You already have a Match Pass for this fixture");
    const price = 25 * USDC_UNIT;
    const acct = this.ensureWallet(wallet);
    if (acct.balance < price) throw new Error("Insufficient mock-USDC balance");
    acct.balance -= price;
    const pass: MatchPass = {
      fixtureId,
      wallet,
      chipsLeft: 30, // $30 of free Moment chips
      purchasedAt: nowSec(),
    };
    this.matchPasses.set(key, pass);
    this.addXp(wallet, XP.MATCH_PASS);
    this.bump();
    return pass;
  }

  getMatchPass(fixtureId: string, wallet: string): MatchPass | null {
    return this.matchPasses.get(`${fixtureId}:${wallet}`) ?? null;
  }

  // ── squads ─────────────────────────────────────────────────────────────
  createSquad(name: string, captain: string, basket: string[]): Squad {
    if (!name.trim()) throw new Error("Squad needs a name");
    if (basket.length < 1) throw new Error("Pick at least one market for the basket");
    for (const id of basket) {
      if (!this.markets.has(id)) throw new Error(`Unknown market ${id}`);
    }
    const squadId = `squad-${captain.slice(0, 6)}-${nowSec()}`;
    const squad: Squad = {
      squadId,
      name: name.trim().slice(0, 40),
      captain,
      members: [captain],
      vaultBalance: 0,
      basket,
      createdAt: nowSec(),
    };
    this.squads.set(squadId, squad);
    this.addXp(captain, XP.SQUAD_JOIN);
    this.bump();
    return squad;
  }

  joinSquad(squadId: string, wallet: string, depositWhole: number): Squad {
    const s = this.squads.get(squadId);
    if (!s) throw new Error("Squad not found");
    if (s.members.length >= 20) throw new Error("Squad is full (20 max)");
    if (!s.members.includes(wallet)) s.members.push(wallet);
    if (depositWhole > 0) {
      const amt = Math.round(depositWhole * USDC_UNIT);
      const acct = this.ensureWallet(wallet);
      if (acct.balance < amt) throw new Error("Insufficient mock-USDC balance");
      acct.balance -= amt;
      s.vaultBalance += amt;
    }
    this.addXp(wallet, XP.SQUAD_JOIN);
    this.bump();
    return s;
  }

  listSquads(): Squad[] {
    return [...this.squads.values()].sort((a, b) => b.vaultBalance - a.vaultBalance);
  }

  // ── macro settlement (demo oracle) ─────────────────────────────────────
  settleMacro(marketId: string, winningOutcome: string, settlerWallet?: string): SettleOutcome {
    const m = this.markets.get(marketId);
    if (!m || m.kind !== "macro") return { ok: false, error: "Not a macro market", status: "open" };
    if (m.status === "settled") {
      return { ok: true, receipt: m.settlementReceiptId ? this.receipts.get(m.settlementReceiptId) : undefined, status: "settled" };
    }
    if (!m.outcomes.some((o) => o.id === winningOutcome)) {
      return { ok: false, error: "Unknown outcome", status: m.status };
    }
    for (const p of this.positionsForMarket(marketId)) {
      if (p.outcome === winningOutcome) {
        p.claimStatus = "won";
        p.payout = Math.round(p.shares * USDC_UNIT);
      } else {
        p.claimStatus = "lost";
        p.payout = 0;
      }
    }
    m.status = "settled";
    m.winningOutcome = winningOutcome;
    if (settlerWallet) this.lastSettler.set(marketId, settlerWallet);
    this.bump();
    return { ok: true, status: "settled" };
  }

  listMacroMarkets(): Market[] {
    return [...this.markets.values()].filter((m) => m.kind === "macro");
  }

  // ── tip the keeper ─────────────────────────────────────────────────────
  tipKeeper(fromWallet: string, marketId: string, amountWhole: number): KeeperTip {
    const toWallet = this.lastSettler.get(marketId);
    if (!toWallet) throw new Error("No settler recorded for this market yet");
    if (toWallet === fromWallet) throw new Error("Cannot tip yourself");
    const amt = Math.round(amountWhole * USDC_UNIT);
    if (amt <= 0) throw new Error("Tip must be positive");
    const from = this.ensureWallet(fromWallet);
    if (from.balance < amt) throw new Error("Insufficient mock-USDC balance");
    from.balance -= amt;
    this.ensureWallet(toWallet).balance += amt;
    const tip: KeeperTip = {
      tipId: `tip-${nowSec()}`,
      fromWallet,
      toWallet,
      marketId,
      amount: amt,
      createdAt: nowSec(),
      tx: demoId(`tip:${marketId}:${fromWallet}`),
    };
    this.keeperTips.unshift(tip);
    this.addXp(fromWallet, XP.TIP_KEEPER);
    this.bump();
    return tip;
  }

  sentimentForFixture(fixtureId: string, limit = 20): SentimentEvent[] {
    return this.sentiment.filter((s) => s.fixtureId === fixtureId).slice(0, limit);
  }

  recentSentiment(limit = 30): SentimentEvent[] {
    return this.sentiment.slice(0, limit);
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
    if (!f.firstScorer && f.score.home === 0 && f.score.away === 0) {
      if (ev.score.home > 0 && ev.score.away === 0) f.firstScorer = "home";
      else if (ev.score.away > 0 && ev.score.home === 0) f.firstScorer = "away";
    }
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
    if (final && ev.seq >= 1) {
      f.finalSeq = ev.seq;
      f.finalPeriod = 0;
      f.finalitySource = "replay";
    }

    for (const m of this.marketsForFixture(fixtureId)) {
      if (m.kind === "micro" || m.status === "settled") continue;
      if (final && f.finalSeq && f.finalSeq >= 1) m.status = "settlement_ready";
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
    f.firstScorer = undefined;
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

  // ── Replay Vault (captured TxLINE historical cassettes) ─────────────────
  async startJudgeDemo(fixtureId = "18192996"): Promise<{ fixtureId: string; totalEvents: number; ribbon: string[] }> {
    const { getDemoCassette } = await import("./seed/cassettes");
    const { HistoricalReplaySource } = await import("./txline/historicalClient");
    const cassette = getDemoCassette(fixtureId);
    if (!cassette) throw new Error(`Replay cassette ${fixtureId} is not available`);
    this.stopJudgeDemoTimer();
    this.stopTimer();
    this.stopLivePump();

    // Isolate judge demo: swap source to historical for proofs during this session.
    this.source = new HistoricalReplaySource(cassette);
    this.fixtures.clear();
    this.markets.clear();
    this.positions.clear();
    this.receipts.clear();
    this.accounts.clear();
    this.settleErrors.clear();
    this.lastProcessedSeq.clear();
    this.recentEvents.clear();
    this.curatorDecisions.clear();
    this.lastGraphNode.clear();
    this.priceJumps = [];

    const kickoffTime = nowSec() - 2 * 3600;
    const fixture: Fixture = {
      fixtureId: cassette.fixtureId,
      competitionId: cassette.competitionId,
      competition: cassette.competition,
      homeTeamId: (cassette as any).homeTeamId ?? 0,
      homeTeam: cassette.homeTeam,
      awayTeamId: (cassette as any).awayTeamId ?? 0,
      awayTeam: cassette.awayTeam,
      kickoffTime,
      status: "open",
      txlineSource: "replay",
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
    const odds = await this.source.getOddsSnapshot?.(cassette.fixtureId);
    if (odds) applyOddsToMarkets(markets, odds);

    const ribbon = [
      "1. TxLINE StablePrice / model prior seeds match-result & over 2.5 LMSR",
      "2. Historical score events reshape the graph; only fills move exchange prices",
      "3. game_finalised (period 100) unlocks settlement-ready",
      "4. Final proof settles selected market → inspectable receipt",
    ];
    this.judgeDemo = {
      active: true,
      fixtureId: cassette.fixtureId,
      playing: false,
      speed: DEFAULT_SPEED,
      cursor: 0,
      totalEvents: cassette.events.length,
      ribbon,
      timer: null,
    };
    this.bump({ topic: "replay", fixtureId: cassette.fixtureId, material: true });
    return { fixtureId: cassette.fixtureId, totalEvents: cassette.events.length, ribbon };
  }

  judgeDemoState() {
    return {
      active: this.judgeDemo.active,
      fixtureId: this.judgeDemo.fixtureId,
      playing: this.judgeDemo.playing,
      speed: this.judgeDemo.speed,
      clock: 0,
      cursor: this.judgeDemo.cursor,
      totalEvents: this.judgeDemo.totalEvents,
      ribbon: this.judgeDemo.ribbon,
      finished: this.judgeDemo.cursor >= this.judgeDemo.totalEvents && this.judgeDemo.totalEvents > 0,
    };
  }

  async stepJudgeDemo(n = 1): Promise<{ cursor: number; finished: boolean }> {
    if (!this.judgeDemo.active || !this.judgeDemo.fixtureId) {
      throw new Error("Judge demo not started");
    }
    const { getDemoCassette } = await import("./seed/cassettes");
    const events = getDemoCassette(this.judgeDemo.fixtureId)?.events ?? [];
    let applied = 0;
    while (applied < n && this.judgeDemo.cursor < events.length) {
      this.ingestEvent(events[this.judgeDemo.cursor]);
      this.judgeDemo.cursor++;
      applied++;
    }
    const finished = this.judgeDemo.cursor >= events.length;
    if (finished) this.judgeDemo.playing = false;
    this.bump({ topic: "replay", fixtureId: this.judgeDemo.fixtureId, material: true });
    return { cursor: this.judgeDemo.cursor, finished };
  }

  playJudgeDemo(speed?: number) {
    if (!this.judgeDemo.active) throw new Error("Judge demo not started");
    if (speed) this.judgeDemo.speed = speed;
    this.judgeDemo.playing = true;
    this.startJudgeDemoTimer();
    this.bump({ topic: "replay", fixtureId: this.judgeDemo.fixtureId ?? undefined, material: true });
  }

  /** Mark playback active without creating a per-session timer. RuntimeRegistry's shared scheduler drives steps. */
  beginScheduledJudgeDemo(speed?: number) {
    if (!this.judgeDemo.active) throw new Error("Judge demo not started");
    if (speed) this.setJudgeDemoSpeed(speed);
    this.stopJudgeDemoTimer();
    this.judgeDemo.playing = true;
    this.bump({ topic: "replay", fixtureId: this.judgeDemo.fixtureId ?? undefined, material: true });
  }

  pauseJudgeDemo() {
    this.judgeDemo.playing = false;
    this.stopJudgeDemoTimer();
    this.bump({ topic: "replay", fixtureId: this.judgeDemo.fixtureId ?? undefined, material: true });
  }

  setJudgeDemoSpeed(speed: number) {
    if (![1, 2, 4, 8].includes(speed)) throw new Error("Replay speed must be 1, 2, 4, or 8");
    this.judgeDemo.speed = speed;
    this.bump({ topic: "replay", fixtureId: this.judgeDemo.fixtureId ?? undefined, material: true });
  }

  private startJudgeDemoTimer() {
    if (this.judgeDemo.timer) return;
    this.judgeDemo.timer = setInterval(() => {
      if (!this.judgeDemo.playing) {
        this.stopJudgeDemoTimer();
        return;
      }
      void this.stepJudgeDemo(Math.max(1, Math.round(this.judgeDemo.speed))).then((r) => {
        if (r.finished) this.stopJudgeDemoTimer();
      });
    }, TICK_MS * 4);
  }

  private stopJudgeDemoTimer() {
    if (this.judgeDemo.timer) {
      clearInterval(this.judgeDemo.timer);
      this.judgeDemo.timer = null;
    }
  }

  resetDemo() {
    this.stopTimer();
    this.stopJudgeDemoTimer();
    this.stopLivePump();
    this.liveClock.clear();
    this.p1IsHome.clear();
    if (this.livePollTimer) {
      clearInterval(this.livePollTimer);
      this.livePollTimer = null;
    }
    this.bootTime = nowSec();
    this.judgeDemo = {
      active: false,
      fixtureId: null,
      playing: false,
      speed: DEFAULT_SPEED,
      cursor: 0,
      totalEvents: 0,
      ribbon: [],
      timer: null,
    };
    this.replay = {
      activeFixtureId: null,
      playing: false,
      speed: DEFAULT_SPEED,
      clock: 0,
      cursor: 0,
      finished: false,
      timer: null,
    };
    // Always rebuild source from env so Judge Mode doesn't strand the process on historical.
    this.source = createTxlineSource(this.bootTime);
    if (this.source.mode === "live") {
      this.fixtures.clear();
      this.markets.clear();
      this.positions.clear();
      this.receipts.clear();
      this.accounts.clear();
      this.settleErrors.clear();
      this.profiles.clear();
      this.parlays.clear();
      this.sentiment = [];
      this.matchPasses.clear();
      this.squads.clear();
      this.keeperTips = [];
      this.lastSettler.clear();
      this.priceJumps = [];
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
