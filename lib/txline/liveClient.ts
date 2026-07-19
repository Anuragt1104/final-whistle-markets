// Live TxlineSource — talks to the real TxLINE API.
//
// Auth (per docs, confirmed live): POST /auth/guest/start -> { token } (guest
// JWT), then every data call carries `Authorization: Bearer <jwt>` +
// `X-Api-Token: <api-token>`.
//
// Endpoints used:
//   GET /api/fixtures/snapshot?competitionId&startEpochDay   (schedule)
//   GET /api/scores/snapshot/{fixtureId}                      (current scores)
//   GET /api/scores/stat-validation?fixtureId&seq&statKey...  (Merkle proof)
//
// Notes from the live feed: StartTime/Ts are in MILLISECONDS; proof hashes are
// byte ARRAYS; the World Cup competitionId is 72; the per-event `Stats` map is
// keyed by TxLINE composite stat keys (period*1000 + base), keys 1..8 for the
// two participants — exactly the encoding in lib/stats.ts.

import { foldProof, hashStat } from "../merkle";
import type { MerkleNode, ScoresStatValidation, StatToProve } from "../types";
import type {
  NormalizedFixture,
  ProofResult,
  ScoreState,
  StatValidationArgs,
  StreamHandlers,
  StreamStop,
  TxlineSource,
  TxlineStatusInfo,
} from "./source";

// ── SSE framing ──────────────────────────────────────────────────────────────
// TxLINE streams (live /api/scores/stream AND the historical endpoint) are
// SSE-framed: blocks of `id:` / `event:` / `data:` lines separated by blank
// lines. This incremental parser survives frames split across network chunks.

export interface SseEvent {
  id?: string;
  event?: string;
  data?: string;
}

export class SseParser {
  private buffer = "";

  /** Feed a chunk of text; returns the complete events it terminated. */
  push(chunk: string): SseEvent[] {
    this.buffer += chunk;
    const events: SseEvent[] = [];
    let sep: number;
    // A blank line terminates an event block ("\n\n"; tolerate CRLF).
    while ((sep = this.buffer.search(/\r?\n\r?\n/)) !== -1) {
      const rawBlock = this.buffer.slice(0, sep);
      this.buffer = this.buffer.slice(sep).replace(/^\r?\n\r?\n/, "");
      const ev: SseEvent = {};
      for (const line of rawBlock.split(/\r?\n/)) {
        const m = line.match(/^(id|event|data):\s?(.*)$/);
        if (!m) continue;
        if (m[1] === "data") ev.data = ev.data === undefined ? m[2] : `${ev.data}\n${m[2]}`;
        else if (m[1] === "id") ev.id = m[2];
        else ev.event = m[2];
      }
      if (ev.id !== undefined || ev.event !== undefined || ev.data !== undefined) events.push(ev);
    }
    return events;
  }
}

interface LiveConfig {
  baseUrl: string;
  apiToken: string;
  guestJwt?: string;
  competitionId?: number;
}

const WORLD_CUP_COMPETITION = 72;
// How far back to pull finished fixtures (days). ~28 covers the tournament.
const PAST_WINDOW_DAYS = 28;
// Full-time StatusId observed in the scores stream.
const STATUS_FULL_TIME = 5;

/** Normalize a TxLINE hash (byte array | base64 | hex) to lowercase hex. */
function toHex(v: unknown): string {
  if (Array.isArray(v)) return Buffer.from(v as number[]).toString("hex");
  if (typeof v !== "string") return "";
  if (/^[0-9a-fA-F]+$/.test(v) && v.length % 2 === 0) return v.toLowerCase();
  try {
    return Buffer.from(v, "base64").toString("hex");
  } catch {
    return v;
  }
}

function mapNodes(arr: unknown): MerkleNode[] {
  if (!Array.isArray(arr)) return [];
  return arr.map((n: any) => ({ hash: toHex(n.hash), isRightSibling: !!n.isRightSibling }));
}

function mapStat(s: any): StatToProve | undefined {
  if (!s) return undefined;
  return { key: Number(s.key), value: Number(s.value), period: Number(s.period) };
}

function num(v: any): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export class LiveTxlineSource implements TxlineSource {
  readonly mode = "live" as const;
  private participant1IsHome = new Map<string, boolean>();
  private jwt?: string;

  constructor(private cfg: LiveConfig) {
    this.jwt = cfg.guestJwt;
  }

  private get competitionId(): number {
    return this.cfg.competitionId ?? WORLD_CUP_COMPETITION;
  }

  private async ensureJwt(): Promise<string> {
    if (this.jwt) return this.jwt;
    const res = await fetch(`${this.cfg.baseUrl}/auth/guest/start`, { method: "POST" });
    if (!res.ok) throw new Error(`TxLINE guest auth failed: ${res.status} ${await safeText(res)}`);
    const json = (await res.json()) as { token?: string };
    if (!json.token) throw new Error("TxLINE guest auth returned no token");
    this.jwt = json.token;
    return this.jwt;
  }

  private async headers(): Promise<Record<string, string>> {
    const jwt = await this.ensureJwt();
    return { Authorization: `Bearer ${jwt}`, "X-Api-Token": this.cfg.apiToken, Accept: "application/json" };
  }

  /** GET with a single 401-retry (JWT refresh). */
  private async get(path: string): Promise<Response> {
    let res = await fetch(`${this.cfg.baseUrl}${path}`, { headers: await this.headers() });
    if (res.status === 401) {
      this.jwt = undefined;
      res = await fetch(`${this.cfg.baseUrl}${path}`, { headers: await this.headers() });
    }
    return res;
  }

  async listFixtures(): Promise<NormalizedFixture[]> {
    const comp = this.competitionId;
    const todayEpochDay = Math.floor(Date.now() / 1000 / 86400);
    const paths = [
      `/api/fixtures/snapshot?competitionId=${comp}`, // forward window (upcoming/current)
      `/api/fixtures/snapshot?competitionId=${comp}&startEpochDay=${todayEpochDay - PAST_WINDOW_DAYS}`, // past
    ];
    const byId = new Map<string, NormalizedFixture>();
    for (const p of paths) {
      const res = await this.get(p);
      if (!res.ok) continue;
      const rows = (await res.json()) as any[];
      if (!Array.isArray(rows)) continue;
      for (const r of rows) {
        if (typeof r.Participant1IsHome !== "boolean") continue;
        const p1Home = r.Participant1IsHome;
        const f: NormalizedFixture = {
          fixtureId: String(r.FixtureId),
          competitionId: num(r.CompetitionId),
          competition: String(r.Competition ?? "World Cup"),
          homeTeamId: p1Home ? num(r.Participant1Id) : num(r.Participant2Id),
          homeTeam: p1Home ? String(r.Participant1) : String(r.Participant2),
          awayTeamId: p1Home ? num(r.Participant2Id) : num(r.Participant1Id),
          awayTeam: p1Home ? String(r.Participant2) : String(r.Participant1),
          kickoffTime: Math.floor(num(r.StartTime) / 1000), // ms -> s
          participant1IsHome: p1Home,
        };
        this.participant1IsHome.set(f.fixtureId, p1Home);
        byId.set(f.fixtureId, f);
      }
    }
    return [...byId.values()];
  }

  async getScores(fixtureId: string): Promise<ScoreState | null> {
    const res = await this.get(`/api/scores/snapshot/${fixtureId}`);
    if (!res.ok) return null;
    let events: any[];
    try {
      events = (await res.json()) as any[];
    } catch {
      return null;
    }
    if (!Array.isArray(events) || events.length === 0) return null;

    // Latest cumulative stats = the highest-Seq event carrying a Stats map.
    const sorted = events.slice().sort((a, b) => num(b.Seq) - num(a.Seq));
    const latestWithStats = sorted.find((e) => e.Stats && typeof e.Stats === "object") ?? sorted[0];
    const stats = latestWithStats.Stats ?? {};
    const observedMapping = sorted.find((event) => typeof event.Participant1IsHome === "boolean")?.Participant1IsHome;
    const p1Home = typeof observedMapping === "boolean" ? observedMapping : this.participant1IsHome.get(fixtureId);
    if (typeof p1Home !== "boolean") return null;

    // Composite keys 1..8 (period 0). Odd = participant1, even = participant2.
    const g = (p1Key: number, p2Key: number) => ({
      home: num(stats[p1Home ? p1Key : p2Key]),
      away: num(stats[p1Home ? p2Key : p1Key]),
    });

    const statusFinal = events.some((e) => {
      const sid = num(e.StatusId ?? e.statusId);
      const period = num(e.Period ?? e.period);
      const action = String(e.Action ?? e.action ?? "");
      return sid === STATUS_FULL_TIME || sid === 100 || period === 100 || action === "game_finalised";
    });
    const finalEv = events.find((e) => {
      const sid = num(e.StatusId ?? e.statusId);
      const period = num(e.Period ?? e.period);
      const action = String(e.Action ?? e.action ?? "");
      return sid === STATUS_FULL_TIME || sid === 100 || period === 100 || action === "game_finalised";
    });
    const byTs = events.slice().sort((a, b) => num(b.Ts) - num(a.Ts));
    const lastEventTs = num(byTs[0]?.Ts);
    const clockRunning = !!byTs[0]?.Clock?.Running;
    const clockEvent = byTs.find((e) => e.Clock && typeof e.Clock.Seconds === "number");
    const minute = clockEvent ? Math.round(num(clockEvent.Clock.Seconds) / 60) : statusFinal ? 90 : 0;

    let finalitySource: ScoreState["finalitySource"];
    if (finalEv) {
      const action = String(finalEv.Action ?? finalEv.action ?? "");
      const period = num(finalEv.Period ?? finalEv.period);
      const sid = num(finalEv.StatusId ?? finalEv.statusId);
      if (action === "game_finalised") finalitySource = "game_finalised";
      else if (period === 100 || sid === 100) finalitySource = "period_100";
      else finalitySource = "status_5";
    }

    return {
      score: g(1, 2),
      corners: g(7, 8),
      yellowCards: g(3, 4),
      redCards: g(5, 6),
      minute,
      lastSeq: num(sorted[0].Seq),
      started: true,
      statusFinal,
      lastEventTs,
      clockRunning,
      finalPeriod: finalEv ? num(finalEv.Period ?? finalEv.period) || (statusFinal ? 100 : undefined) : undefined,
      finalitySource,
    };
  }

  async getStatValidation(args: StatValidationArgs): Promise<ProofResult> {
    const qs =
      `?fixtureId=${args.fixtureId}&seq=${args.seq}&statKey=${args.statKey}` +
      (args.statKey2 !== undefined ? `&statKey2=${args.statKey2}` : "");
    const res = await this.get(`/api/scores/stat-validation${qs}`);
    if (!res.ok) throw new Error(`TxLINE stat-validation failed: ${res.status} ${await safeText(res)}`);
    const raw: any = await res.json();

    const validation: ScoresStatValidation = {
      ts: num(raw.ts),
      statToProve: mapStat(raw.statToProve)!,
      eventStatRoot: toHex(raw.eventStatRoot),
      summary: {
        fixtureId: num(raw.summary?.fixtureId ?? args.fixtureId),
        updateStats: {
          updateCount: num(raw.summary?.updateStats?.updateCount),
          minTimestamp: num(raw.summary?.updateStats?.minTimestamp),
          maxTimestamp: num(raw.summary?.updateStats?.maxTimestamp),
        },
        eventStatsSubTreeRoot: toHex(raw.summary?.eventStatsSubTreeRoot),
      },
      statProof: mapNodes(raw.statProof),
      subTreeProof: mapNodes(raw.subTreeProof),
      mainTreeProof: mapNodes(raw.mainTreeProof),
      statToProve2: mapStat(raw.statToProve2),
      statProof2: raw.statProof2 ? mapNodes(raw.statProof2) : undefined,
    };

    // The authoritative root is the Txoracle on-chain daily root; TxLINE's proof
    // uses its own hashing, so we surface the fixture sub-tree root as a real
    // reference rather than claim an off-chain reconstruction.
    const mainRoot = validation.summary.eventStatsSubTreeRoot || foldProof(hashStat(validation.statToProve), validation.statProof);

    return {
      validation,
      mainRoot,
      anchored: true,
      source: "live",
      endpoint: `${this.cfg.baseUrl}/api/scores/stat-validation${qs}`,
    };
  }

  /**
   * Open the real-time scores stream (all fixtures) and deliver each Scores
   * record to `onFrame`. Reconnects with backoff and resumes via Last-Event-ID;
   * a JWT expiry mid-stream triggers a refresh on the next attempt. Returns a
   * stop function that closes the stream permanently.
   */
  streamEvents(handlers: StreamHandlers): StreamStop {
    let stopped = false;
    let controller: AbortController | null = null;
    let lastEventId: string | undefined;
    let backoffMs = 1_000;

    const run = async () => {
      while (!stopped) {
        try {
          const jwt = await this.ensureJwt();
          controller = new AbortController();
          const headers: Record<string, string> = {
            Authorization: `Bearer ${jwt}`,
            "X-Api-Token": this.cfg.apiToken,
            Accept: "text/event-stream",
          };
          if (lastEventId) headers["Last-Event-ID"] = lastEventId;
          // cache:"no-store" is REQUIRED under Next.js: its patched fetch
          // otherwise buffers the (never-ending) SSE body for its data cache.
          const res = await fetch(`${this.cfg.baseUrl}/api/scores/stream`, {
            headers,
            signal: controller.signal,
            cache: "no-store",
          });
          if (res.status === 401) {
            this.jwt = undefined; // force refresh next attempt
            throw new Error("stream 401 — refreshing JWT");
          }
          if (!res.ok || !res.body) throw new Error(`stream failed: ${res.status}`);

          handlers.onStatus?.("connected");
          backoffMs = 1_000; // reset backoff on a good connection
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          const parser = new SseParser();
          for (;;) {
            const { done, value } = await reader.read();
            if (done || stopped) break;
            for (const ev of parser.push(decoder.decode(value, { stream: true }))) {
              if (ev.id) lastEventId = ev.id;
              if (ev.event === "heartbeat" || ev.data === undefined) continue;
              try {
                handlers.onFrame(JSON.parse(ev.data));
              } catch {
                /* malformed frame — skip */
              }
            }
          }
        } catch {
          /* fall through to reconnect */
        }
        if (stopped) break;
        handlers.onStatus?.("reconnecting");
        await new Promise((r) => setTimeout(r, backoffMs));
        backoffMs = Math.min(backoffMs * 2, 30_000);
      }
      handlers.onStatus?.("stopped");
    };
    void run();

    return () => {
      stopped = true;
      controller?.abort();
    };
  }

  async getOddsSnapshot(fixtureId: string): Promise<import("./source").OddsSnapshot | null> {
    try {
      const res = await this.get(`/api/odds/snapshot/${fixtureId}`);
      if (!res.ok) return null;
      const raw = (await res.json()) as any[];
      if (!Array.isArray(raw) || raw.length === 0) {
        const mapping = this.participant1IsHome.get(fixtureId);
        if (typeof mapping !== "boolean") return null;
        return {
          fixtureId,
          participant1IsHome: mapping,
          matchResult: { home: 1 / 3, draw: 1 / 3, away: 1 / 3 },
          over25: { over: 0.5, under: 0.5 },
          source: "neutral",
          raw: [],
        };
      }
      const parsePct = (row: any): number[] | null => {
        const pct = (row.Pct ?? []).map((x: string) => Number(x));
        if (pct.length < 2 || pct.some((n: number) => !Number.isFinite(n))) return null;
        const sum = pct.reduce((a: number, b: number) => a + b, 0);
        if (sum <= 0) return null;
        return pct.map((n: number) => n / sum);
      };
      // Prefer full-match 1X2 (MarketPeriod null) over half markets.
      const oneX2 =
        raw.find(
          (r) =>
            r.SuperOddsType === "1X2_PARTICIPANT_RESULT" &&
            (r.MarketPeriod == null || r.MarketPeriod === ""),
        ) ?? raw.find((r) => r.SuperOddsType === "1X2_PARTICIPANT_RESULT");
      const ou =
        raw.find(
          (r) =>
            r.SuperOddsType === "OVERUNDER_PARTICIPANT_GOALS" &&
            String(r.MarketParameters ?? "").includes("line=2.5") &&
            (r.MarketPeriod == null || r.MarketPeriod === ""),
        ) ??
        raw.find(
          (r) =>
            r.SuperOddsType === "OVERUNDER_PARTICIPANT_GOALS" &&
            String(r.MarketParameters ?? "").includes("2.5"),
        );
      // Fixture-level home flag if present on any row.
      const explicit = raw.find((r) => typeof r.Participant1IsHome === "boolean")?.Participant1IsHome;
      const p1Home = typeof explicit === "boolean" ? explicit : this.participant1IsHome.get(fixtureId);
      if (typeof p1Home !== "boolean") return null;
      let matchResult: { home: number; draw: number; away: number } | undefined;
      if (oneX2) {
        const pct = parsePct(oneX2);
        if (pct && pct.length >= 3) {
          // PriceNames: part1, draw, part2 — map via Participant1IsHome later in applyOddsToMarkets
          matchResult = { home: pct[0], draw: pct[1], away: pct[2] };
        }
      }
      let over25: { over: number; under: number } | undefined;
      if (ou) {
        const pct = parsePct(ou);
        if (pct && pct.length >= 2) {
          const names: string[] = ou.PriceNames ?? ["over", "under"];
          const overIdx = names.findIndex((n) => /over/i.test(n));
          const underIdx = names.findIndex((n) => /under/i.test(n));
          over25 = {
            over: pct[overIdx >= 0 ? overIdx : 0],
            under: pct[underIdx >= 0 ? underIdx : 1],
          };
        }
      }
      return {
        fixtureId,
        participant1IsHome: p1Home,
        matchResult,
        over25,
        source: matchResult || over25 ? "stableprice" : "neutral",
        raw,
      };
    } catch {
      return null;
    }
  }

  status(): TxlineStatusInfo {
    return {
      mode: "live",
      baseUrl: this.cfg.baseUrl,
      configured: !!this.cfg.apiToken,
      detail: this.cfg.apiToken
        ? `Live: ${this.cfg.baseUrl} · World Cup (competition ${this.competitionId}). Real fixtures, scores and on-chain-anchored Merkle proofs.`
        : "Live mode selected but TXLINE_API_TOKEN is not set.",
    };
  }
}

async function safeText(res: Response): Promise<string> {
  try {
    return (await res.text()).slice(0, 200);
  } catch {
    return "";
  }
}
