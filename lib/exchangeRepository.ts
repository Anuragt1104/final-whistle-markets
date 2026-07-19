import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import type { RuntimeId } from "./runtime";
import type { ExchangeState, Store, TradeResult } from "./store";
import type { MatchEvent } from "./types";

export type TradeSide = "buy" | "sell";

export interface QuoteCommand {
  marketId: string;
  walletId: string;
  outcome: string;
  side: TradeSide;
  amount?: number;
  shares?: number;
}

export interface TradeCommand extends QuoteCommand {
  expectedRevision: number;
  clientOrderId: string;
}

export interface ExchangeQuote {
  revision: number;
  shares: number;
  cost: number;
  avgPrice: number;
  priceImpact: number;
  pricesAfter: Record<string, number>;
  balance: number;
  expiresAt: number;
}

export interface TradeFill extends TradeResult {
  tradeId: string;
  clientOrderId: string;
  marketId: string;
  outcome: string;
  side: TradeSide;
  revision: number;
  filledAt: number;
}

export class StaleQuoteError extends Error {
  constructor(readonly currentRevision: number) {
    super(`Quote is stale; market revision is now ${currentRevision}`);
    this.name = "StaleQuoteError";
  }
}

export interface ExchangeRepository {
  quote(store: Store, runtimeId: RuntimeId, command: QuoteCommand): Promise<ExchangeQuote>;
  execute(store: Store, runtimeId: RuntimeId, command: TradeCommand): Promise<TradeFill>;
  hydrate(store: Store, runtimeId: RuntimeId): Promise<void>;
  transact<T>(store: Store, runtimeId: RuntimeId, operation: () => Promise<T> | T): Promise<T>;
  health(): Promise<{ configured: boolean; ready: boolean; detail: string }>;
  recordEvent(store: Store, runtimeId: RuntimeId, event: MatchEvent): Promise<void>;
  recordReplay(runtimeId: RuntimeId, state: unknown): Promise<void>;
  acquireIngestionLeadership(): Promise<boolean>;
}

function buildQuote(store: Store, command: QuoteCommand): ExchangeQuote {
  const market = store.getMarket(command.marketId);
  if (!market) throw new Error("Market not found");
  if (!store.isTradable(market)) throw new Error(`Market is ${market.status} — trading closed`);
  const before = store.impliedFor(market);
  const index = market.outcomes.findIndex((outcome) => outcome.id === command.outcome);
  if (index < 0) throw new Error("Unknown outcome");
  if (command.side === "sell") {
    const shares = Number(command.shares);
    if (!Number.isFinite(shares) || shares <= 0) throw new Error("Shares must be positive");
    const quote = store.quoteSell(command.marketId, command.outcome, shares);
    const pricesAfter = Object.fromEntries(market.outcomes.map((outcome, i) => [outcome.id, quote.pricesAfter[i]]));
    return {
      revision: market.revision ?? 0,
      shares: -shares,
      cost: -Math.round(quote.proceeds * 1_000_000),
      avgPrice: quote.avgPrice,
      priceImpact: Math.abs((pricesAfter[command.outcome] ?? 0) - (before[command.outcome] ?? 0)),
      pricesAfter,
      balance: store.getBalance(command.walletId),
      expiresAt: Date.now() + 10_000,
    };
  }
  const amount = Number(command.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("Amount must be positive");
  const quote = store.quoteBuy(command.marketId, command.outcome, amount);
  const pricesAfter = Object.fromEntries(market.outcomes.map((outcome, i) => [outcome.id, quote.pricesAfter[i]]));
  return {
    revision: market.revision ?? 0,
    shares: quote.shares,
    cost: Math.round(quote.cost * 1_000_000),
    avgPrice: quote.avgPrice,
    priceImpact: Math.abs((pricesAfter[command.outcome] ?? 0) - (before[command.outcome] ?? 0)),
    pricesAfter,
    balance: store.getBalance(command.walletId),
    expiresAt: Date.now() + 10_000,
  };
}

function applyTrade(store: Store, command: TradeCommand): TradeFill {
  const result = command.side === "sell"
    ? store.sell(command.marketId, command.walletId, command.outcome, Number(command.shares))
    : store.buy(command.marketId, command.walletId, command.outcome, Number(command.amount));
  return {
    ...result,
    tradeId: randomUUID(),
    clientOrderId: command.clientOrderId,
    marketId: command.marketId,
    outcome: command.outcome,
    side: command.side,
    revision: store.getMarket(command.marketId)?.revision ?? 0,
    filledAt: Date.now(),
  };
}

class RuntimeMutex {
  private tails = new Map<string, Promise<void>>();

  async run<T>(key: string, operation: () => Promise<T>): Promise<T> {
    const prior = this.tails.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => { release = resolve; });
    const tail = prior.then(() => current);
    this.tails.set(key, tail);
    await prior;
    try { return await operation(); }
    finally {
      release();
      if (this.tails.get(key) === tail) this.tails.delete(key);
    }
  }
}

export class InMemoryExchangeRepository implements ExchangeRepository {
  private states = new Map<RuntimeId, ExchangeState>();
  private fills = new Map<string, TradeFill>();
  private mutex = new RuntimeMutex();
  private events = new Map<string, MatchEvent>();

  async quote(store: Store, runtimeId: RuntimeId, command: QuoteCommand) {
    await this.hydrate(store, runtimeId);
    return buildQuote(store, command);
  }

  async execute(store: Store, runtimeId: RuntimeId, command: TradeCommand) {
    return this.mutex.run(runtimeId, async () => {
      const idempotencyKey = `${runtimeId}:${command.clientOrderId}`;
      const prior = this.fills.get(idempotencyKey);
      if (prior) return prior;
      await this.hydrate(store, runtimeId);
      const revision = store.getMarket(command.marketId)?.revision ?? 0;
      if (revision !== command.expectedRevision) throw new StaleQuoteError(revision);
      const fill = applyTrade(store, command);
      this.states.set(runtimeId, store.exportExchangeState());
      this.fills.set(idempotencyKey, structuredClone(fill));
      return fill;
    });
  }

  async hydrate(store: Store, runtimeId: RuntimeId) {
    const state = this.states.get(runtimeId);
    if (state) store.importExchangeState(state);
  }

  async transact<T>(store: Store, runtimeId: RuntimeId, operation: () => Promise<T> | T) {
    return this.mutex.run(runtimeId, async () => {
      await this.hydrate(store, runtimeId);
      const before = store.exportExchangeState();
      try {
        const result = await operation();
        this.states.set(runtimeId, store.exportExchangeState());
        return result;
      } catch (error) {
        store.importExchangeState(before);
        throw error;
      }
    });
  }

  async health() { return { configured: false, ready: true, detail: "memory adapter" }; }
  async recordEvent(_store: Store, runtimeId: RuntimeId, event: MatchEvent) { this.events.set(`${runtimeId}:${event.fixtureId}:${event.seq}`, structuredClone(event)); }
  async recordReplay() { /* process-local adapter */ }
  async acquireIngestionLeadership() { return true; }
}

export class PostgresExchangeRepository implements ExchangeRepository {
  private pool: Pool;
  private schemaReady: Promise<void> | null = null;
  private mutex = new RuntimeMutex();
  private leaderClient: PoolClient | null = null;
  private stateRevisions = new Map<RuntimeId, number>();
  private fills = new Map<string, TradeFill>();

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString, max: 8, connectionTimeoutMillis: 3000 });
  }

  private ensureSchema() {
    if (!this.schemaReady) {
      this.schemaReady = this.pool.query(`
        CREATE SCHEMA IF NOT EXISTS final_whistle;
        CREATE TABLE IF NOT EXISTS final_whistle.runtime_state (
          runtime_id text PRIMARY KEY,
          state jsonb NOT NULL,
          state_revision bigint NOT NULL DEFAULT 0,
          updated_at timestamptz NOT NULL DEFAULT now()
        );
        ALTER TABLE final_whistle.runtime_state ADD COLUMN IF NOT EXISTS state_revision bigint NOT NULL DEFAULT 0;
        CREATE TABLE IF NOT EXISTS final_whistle.runtime_revision (
          runtime_id text PRIMARY KEY,
          revision bigint NOT NULL DEFAULT 0,
          updated_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS final_whistle.market_state (
          runtime_id text NOT NULL,
          market_id text NOT NULL,
          state jsonb NOT NULL,
          revision bigint NOT NULL,
          updated_at timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY (runtime_id, market_id)
        );
        CREATE TABLE IF NOT EXISTS final_whistle.account_state (
          runtime_id text NOT NULL,
          wallet_id text NOT NULL,
          state jsonb NOT NULL,
          updated_at timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY (runtime_id, wallet_id)
        );
        CREATE TABLE IF NOT EXISTS final_whistle.position_state (
          runtime_id text NOT NULL,
          position_id text NOT NULL,
          market_id text NOT NULL,
          wallet_id text NOT NULL,
          state jsonb NOT NULL,
          updated_at timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY (runtime_id, position_id)
        );
        CREATE TABLE IF NOT EXISTS final_whistle.trades (
          runtime_id text NOT NULL,
          client_order_id text NOT NULL,
          fill jsonb NOT NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY (runtime_id, client_order_id)
        );
        CREATE TABLE IF NOT EXISTS final_whistle.fixtures (
          runtime_id text NOT NULL,
          fixture_id text NOT NULL,
          fixture jsonb NOT NULL,
          last_seq bigint NOT NULL DEFAULT 0,
          updated_at timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY (runtime_id, fixture_id)
        );
        CREATE TABLE IF NOT EXISTS final_whistle.events (
          runtime_id text NOT NULL,
          fixture_id text NOT NULL,
          seq bigint NOT NULL,
          event jsonb NOT NULL,
          received_at timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY (runtime_id, fixture_id, seq)
        );
        CREATE TABLE IF NOT EXISTS final_whistle.replay_sessions (
          runtime_id text PRIMARY KEY,
          state jsonb NOT NULL,
          updated_at timestamptz NOT NULL DEFAULT now()
        );
        INSERT INTO final_whistle.runtime_revision(runtime_id, revision)
        SELECT runtime_id, state_revision FROM final_whistle.runtime_state
        ON CONFLICT(runtime_id) DO UPDATE SET revision = GREATEST(final_whistle.runtime_revision.revision, EXCLUDED.revision);
      `).then(() => undefined);
    }
    return this.schemaReady;
  }

  private async readState(client: Pool | PoolClient, runtimeId: RuntimeId) {
    const result = await client.query(
      `SELECT rr.revision, rs.state,
              COALESCE((SELECT jsonb_agg(ms.state) FROM final_whistle.market_state ms WHERE ms.runtime_id = $1), '[]'::jsonb) AS markets,
              COALESCE((SELECT jsonb_agg(ps.state) FROM final_whistle.position_state ps WHERE ps.runtime_id = $1), '[]'::jsonb) AS positions,
              COALESCE((SELECT jsonb_agg(ac.state) FROM final_whistle.account_state ac WHERE ac.runtime_id = $1), '[]'::jsonb) AS accounts
         FROM (SELECT $1::text AS runtime_id) seed
         LEFT JOIN final_whistle.runtime_revision rr ON rr.runtime_id = seed.runtime_id
         LEFT JOIN final_whistle.runtime_state rs ON rs.runtime_id = seed.runtime_id`,
      [runtimeId],
    );
    const row = result.rows[0];
    if (!row) return undefined;
    const legacy = (row.state ?? { markets: [], positions: [], accounts: [], receipts: [] }) as ExchangeState;
    const markets = new Map((legacy.markets ?? []).map((market) => [market.marketId, market]));
    for (const market of row.markets ?? []) markets.set(market.marketId, market);
    const positions = row.positions as ExchangeState["positions"];
    const accounts = row.accounts as ExchangeState["accounts"];
    return {
      state: {
        markets: [...markets.values()],
        positions: positions.length ? positions : legacy.positions ?? [],
        accounts: accounts.length ? accounts : legacy.accounts ?? [],
        receipts: legacy.receipts ?? [],
      },
      revision: Number(row.revision ?? 0),
    };
  }

  private async findFill(runtimeId: RuntimeId, clientOrderId: string) {
    const result = await this.pool.query(
      "SELECT fill FROM final_whistle.trades WHERE runtime_id = $1 AND client_order_id = $2",
      [runtimeId, clientOrderId],
    );
    return result.rows[0]?.fill as TradeFill | undefined;
  }

  async quote(store: Store, runtimeId: RuntimeId, command: QuoteCommand) {
    await this.hydrate(store, runtimeId);
    return buildQuote(store, command);
  }

  async execute(store: Store, runtimeId: RuntimeId, command: TradeCommand) {
    return this.mutex.run(runtimeId, async () => {
      await this.ensureSchema();
      const idempotencyKey = `${runtimeId}:${command.clientOrderId}`;
      const cachedFill = this.fills.get(idempotencyKey);
      if (cachedFill) return cachedFill;
      if (!this.stateRevisions.has(runtimeId)) await this.hydrate(store, runtimeId);
      const revision = store.getMarket(command.marketId)?.revision ?? 0;
      if (revision !== command.expectedRevision) {
        const prior = await this.findFill(runtimeId, command.clientOrderId);
        if (prior) {
          this.fills.set(idempotencyKey, prior);
          return prior;
        }
        throw new StaleQuoteError(revision);
      }
      const before = store.exportExchangeState();
      try {
        const fill = applyTrade(store, command);
        const market = store.getMarket(command.marketId)!;
        const account = store.accounts.get(command.walletId)!;
        const position = store.positionsForMarket(command.marketId)
          .find((item) => item.wallet === command.walletId && item.outcome === command.outcome);
        const knownStateRevision = this.stateRevisions.get(runtimeId) ?? 0;
        // One implicit transaction persists only the rows changed by this fill. Global CAS
        // protects balances if another replica is introduced; no full-state JSON rewrite.
        const persisted = await this.pool.query(
          `WITH prior AS (
             SELECT fill FROM final_whistle.trades WHERE runtime_id = $1 AND client_order_id = $2
           ), revision_write AS (
             INSERT INTO final_whistle.runtime_revision(runtime_id, revision, updated_at)
             SELECT $1, 1, now() WHERE NOT EXISTS (SELECT 1 FROM prior)
             ON CONFLICT(runtime_id) DO UPDATE
               SET revision = final_whistle.runtime_revision.revision + 1, updated_at = now()
               WHERE final_whistle.runtime_revision.revision = $3
                 AND NOT EXISTS (SELECT 1 FROM prior)
             RETURNING revision
           ), market_write AS (
             INSERT INTO final_whistle.market_state(runtime_id, market_id, state, revision)
             SELECT $1, $4, $5::jsonb, $6 FROM revision_write
             ON CONFLICT(runtime_id, market_id) DO UPDATE
               SET state = EXCLUDED.state, revision = EXCLUDED.revision, updated_at = now()
             RETURNING market_id
           ), account_write AS (
             INSERT INTO final_whistle.account_state(runtime_id, wallet_id, state)
             SELECT $1, $7, $8::jsonb FROM revision_write
             ON CONFLICT(runtime_id, wallet_id) DO UPDATE SET state = EXCLUDED.state, updated_at = now()
             RETURNING wallet_id
           ), position_write AS (
             INSERT INTO final_whistle.position_state(runtime_id, position_id, market_id, wallet_id, state)
             SELECT $1, $9, $4, $7, $10::jsonb FROM revision_write WHERE $9::text IS NOT NULL
             ON CONFLICT(runtime_id, position_id) DO UPDATE SET state = EXCLUDED.state, updated_at = now()
             RETURNING position_id
           ), trade_write AS (
             INSERT INTO final_whistle.trades(runtime_id, client_order_id, fill)
             SELECT $1, $2, $11::jsonb FROM revision_write
             ON CONFLICT(runtime_id, client_order_id) DO NOTHING
             RETURNING fill
           )
           SELECT (SELECT fill FROM prior) AS prior_fill,
                  (SELECT fill FROM trade_write) AS applied_fill,
                  (SELECT revision FROM revision_write) AS state_revision`,
          [
            runtimeId,
            command.clientOrderId,
            knownStateRevision,
            market.marketId,
            JSON.stringify(market),
            market.revision ?? 0,
            command.walletId,
            JSON.stringify(account),
            position?.positionId ?? null,
            position ? JSON.stringify(position) : null,
            JSON.stringify(fill),
          ],
        );
        const row = persisted.rows[0];
        if (row?.prior_fill) {
          store.importExchangeState(before);
          await this.hydrate(store, runtimeId);
          const prior = row.prior_fill as TradeFill;
          this.fills.set(idempotencyKey, prior);
          return prior;
        }
        if (!row?.applied_fill) {
          store.importExchangeState(before);
          await this.hydrate(store, runtimeId);
          throw new StaleQuoteError(store.getMarket(command.marketId)?.revision ?? 0);
        }
        this.stateRevisions.set(runtimeId, Number(row.state_revision));
        this.fills.set(idempotencyKey, fill);
        return fill;
      } catch (error) {
        store.importExchangeState(before);
        throw error;
      }
    });
  }

  async hydrate(store: Store, runtimeId: RuntimeId) {
    await this.ensureSchema();
    const saved = await this.readState(this.pool, runtimeId);
    if (saved) {
      store.importExchangeState(saved.state);
      this.stateRevisions.set(runtimeId, saved.revision);
    } else {
      this.stateRevisions.set(runtimeId, 0);
    }
  }

  async transact<T>(store: Store, runtimeId: RuntimeId, operation: () => Promise<T> | T) {
    return this.mutex.run(runtimeId, async () => {
      await this.ensureSchema();
      const client = await this.pool.connect();
      const before = store.exportExchangeState();
      try {
        await client.query("BEGIN");
        await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [runtimeId]);
        const saved = await this.readState(client, runtimeId);
        if (saved) store.importExchangeState(saved.state);
        const result = await operation();
        await client.query(
          `WITH state_write AS (
             INSERT INTO final_whistle.runtime_state(runtime_id, state, state_revision, updated_at) VALUES($1, $2::jsonb, 1, now())
             ON CONFLICT(runtime_id) DO UPDATE SET state = EXCLUDED.state, state_revision = final_whistle.runtime_state.state_revision + 1, updated_at = now()
             RETURNING runtime_id
           ), revision_write AS (
             INSERT INTO final_whistle.runtime_revision(runtime_id, revision, updated_at) VALUES($1, 1, now())
             ON CONFLICT(runtime_id) DO UPDATE SET revision = final_whistle.runtime_revision.revision + 1, updated_at = now()
             RETURNING revision
           ), clear_markets AS (
             DELETE FROM final_whistle.market_state WHERE runtime_id = $1 RETURNING market_id
           ), clear_accounts AS (
             DELETE FROM final_whistle.account_state WHERE runtime_id = $1 RETURNING wallet_id
           ), clear_positions AS (
             DELETE FROM final_whistle.position_state WHERE runtime_id = $1 RETURNING position_id
           )
           SELECT revision FROM revision_write`,
          [runtimeId, JSON.stringify(store.exportExchangeState())],
        ).then((write) => this.stateRevisions.set(runtimeId, Number(write.rows[0].revision)));
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        store.importExchangeState(before);
        throw error;
      } finally {
        client.release();
      }
    });
  }

  async health() {
    try {
      await this.ensureSchema();
      await this.pool.query("SELECT 1");
      return { configured: true, ready: true, detail: "postgres adapter" };
    } catch (error) {
      return { configured: true, ready: false, detail: error instanceof Error ? error.message : "postgres unavailable" };
    }
  }

  async recordEvent(store: Store, runtimeId: RuntimeId, event: MatchEvent) {
    await this.ensureSchema();
    const fixture = store.getFixture(event.fixtureId);
    if (!fixture) return;
    await Promise.all([
      this.pool.query(
        `INSERT INTO final_whistle.events(runtime_id, fixture_id, seq, event) VALUES($1,$2,$3,$4::jsonb)
         ON CONFLICT(runtime_id, fixture_id, seq) DO NOTHING`,
        [runtimeId, event.fixtureId, event.seq, JSON.stringify(event)],
      ),
      this.pool.query(
        `INSERT INTO final_whistle.fixtures(runtime_id, fixture_id, fixture, last_seq, updated_at) VALUES($1,$2,$3::jsonb,$4,now())
         ON CONFLICT(runtime_id, fixture_id) DO UPDATE SET fixture=EXCLUDED.fixture,last_seq=GREATEST(final_whistle.fixtures.last_seq,EXCLUDED.last_seq),updated_at=now()`,
        [runtimeId, event.fixtureId, JSON.stringify(fixture), event.seq],
      ),
    ]);
  }

  async recordReplay(runtimeId: RuntimeId, state: unknown) {
    await this.ensureSchema();
    await this.pool.query(
      `INSERT INTO final_whistle.replay_sessions(runtime_id,state,updated_at) VALUES($1,$2::jsonb,now())
       ON CONFLICT(runtime_id) DO UPDATE SET state=EXCLUDED.state,updated_at=now()`,
      [runtimeId, JSON.stringify(state)],
    );
  }

  async acquireIngestionLeadership() {
    await this.ensureSchema();
    if (this.leaderClient) return true;
    const client = await this.pool.connect();
    const result = await client.query("SELECT pg_try_advisory_lock(hashtext('final-whistle-live-ingestion')) AS acquired");
    if (result.rows[0]?.acquired) {
      this.leaderClient = client;
      return true;
    }
    client.release();
    return false;
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __FWM_EXCHANGE_REPOSITORY__: ExchangeRepository | undefined;
}

export function getExchangeRepository(): ExchangeRepository {
  if (!globalThis.__FWM_EXCHANGE_REPOSITORY__) {
    globalThis.__FWM_EXCHANGE_REPOSITORY__ = process.env.DATABASE_URL
      ? new PostgresExchangeRepository(process.env.DATABASE_URL)
      : new InMemoryExchangeRepository();
  }
  return globalThis.__FWM_EXCHANGE_REPOSITORY__;
}
