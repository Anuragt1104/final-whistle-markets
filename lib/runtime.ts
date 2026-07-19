import { randomUUID } from "node:crypto";
import { Store, getStore } from "./store";
import { getDemoCassette } from "./seed/cassettes";
import type { MatchEvent } from "./types";
import { getExchangeRepository } from "./exchangeRepository";
import { replayCheckpoint, type AdvanceToCheckpointResult, type ReplayCheckpointId } from "./replayCheckpoints";

export type RuntimeId = "live" | `replay:${string}`;

export const REPLAY_SESSION_COOKIE = "fwm_replay_session";
export const DEMO_IDENTITY_COOKIE = "fwm_demo_identity";

export class ReplayRuntime {
  readonly runtimeId: RuntimeId;
  readonly store: Store;

  constructor(readonly sessionId: string, store = new Store({ bootstrap: false })) {
    this.runtimeId = `replay:${sessionId}`;
    this.store = store;
    this.store.setRuntimeId(this.runtimeId);
  }

  async load(fixtureId: string) {
    const result = await this.store.startJudgeDemo(fixtureId);
    await getExchangeRepository().recordReplay(this.runtimeId, this.state()).catch(() => undefined);
    return result;
  }

  async reset(fixtureId: string) {
    getReplayScheduler().pause(this);
    return this.load(fixtureId);
  }

  async step(steps = 1) {
    const result = await this.store.stepJudgeDemo(steps);
    await getExchangeRepository().recordReplay(this.runtimeId, this.state()).catch(() => undefined);
    return result;
  }

  async advanceToCheckpoint(checkpointId: ReplayCheckpointId): Promise<AdvanceToCheckpointResult> {
    const state = this.state();
    if (!state.fixtureId) throw new Error("Replay session not started");
    const checkpoint = replayCheckpoint(state.fixtureId, checkpointId);
    if (!checkpoint) throw new Error(`Checkpoint ${checkpointId} is not available for fixture ${state.fixtureId}`);
    if (checkpoint.cursor < state.cursor) {
      throw new Error("Checkpoint is behind the current replay cursor — rewind before advancing");
    }

    getReplayScheduler().pause(this);
    const cassette = getDemoCassette(state.fixtureId);
    const fromCursor = state.cursor;
    const fromSeq = fromCursor > 0 ? cassette?.events[fromCursor - 1]?.seq ?? null : null;
    const appliedEvents = checkpoint.cursor - fromCursor;
    let advanced = { cursor: fromCursor, finished: state.finished };
    if (appliedEvents > 0) {
      this.store.beginEventBatch();
      try {
        advanced = await this.store.stepJudgeDemo(appliedEvents);
      } finally {
        this.store.endEventBatch({
          topic: "replay",
          fixtureId: state.fixtureId,
          seq: checkpoint.seq,
          material: true,
        });
      }
      await getExchangeRepository().recordReplay(this.runtimeId, this.state()).catch(() => undefined);
    }

    return {
      checkpoint,
      fromCursor,
      toCursor: advanced.cursor,
      fromSeq,
      toSeq: checkpoint.seq,
      appliedEvents,
      finished: advanced.finished,
    };
  }

  play(speed?: number) {
    getReplayScheduler().play(this, speed);
  }

  pause() {
    getReplayScheduler().pause(this);
    void getExchangeRepository().recordReplay(this.runtimeId, this.state());
  }

  setSpeed(speed: number) {
    getReplayScheduler().setSpeed(this, speed);
    void getExchangeRepository().recordReplay(this.runtimeId, this.state());
  }

  state() {
    return this.store.judgeDemoState();
  }
}

export function replayDelayMs(current: MatchEvent, next: MatchEvent, speed: number) {
  const timestampDelta = next.tsMs - current.tsMs;
  const clockDelta = (next.clockSec - current.clockSec) * 1000;
  const reliableTimestamp = timestampDelta > 0 && timestampDelta <= 5 * 60_000;
  const raw = reliableTimestamp ? timestampDelta : clockDelta > 0 ? clockDelta : 250;
  return Math.max(100, Math.min(10_000, raw)) / Math.max(1, speed);
}

class ReplayScheduler {
  private active = new Map<string, { runtime: ReplayRuntime; dueAt: number }>();
  private timer: NodeJS.Timeout | null = null;

  play(runtime: ReplayRuntime, speed?: number) {
    runtime.store.beginScheduledJudgeDemo(speed);
    this.active.set(runtime.sessionId, { runtime, dueAt: Date.now() });
    this.ensureTimer();
  }

  pause(runtime: ReplayRuntime) {
    this.active.delete(runtime.sessionId);
    runtime.store.pauseJudgeDemo();
    this.stopIfIdle();
  }

  setSpeed(runtime: ReplayRuntime, speed: number) {
    runtime.store.setJudgeDemoSpeed(speed);
    const active = this.active.get(runtime.sessionId);
    if (active) active.dueAt = Date.now();
  }

  private ensureTimer() {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), 50);
    this.timer.unref?.();
  }

  private async tick() {
    const now = Date.now();
    for (const [sessionId, entry] of this.active) {
      if (entry.dueAt > now) continue;
      const before = entry.runtime.state();
      const cassette = before.fixtureId ? getDemoCassette(before.fixtureId) : undefined;
      if (!cassette || before.cursor >= cassette.events.length) {
        this.active.delete(sessionId);
        continue;
      }
      const result = await entry.runtime.step(1);
      if (result.finished) {
        this.active.delete(sessionId);
        continue;
      }
      const current = cassette.events[Math.max(0, result.cursor - 1)];
      const next = cassette.events[result.cursor];
      entry.dueAt = now + replayDelayMs(current, next, entry.runtime.state().speed);
    }
    this.stopIfIdle();
  }

  private stopIfIdle() {
    if (!this.active.size && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __FWM_REPLAY_SCHEDULER__: ReplayScheduler | undefined;
}

function getReplayScheduler() {
  if (!globalThis.__FWM_REPLAY_SCHEDULER__) globalThis.__FWM_REPLAY_SCHEDULER__ = new ReplayScheduler();
  return globalThis.__FWM_REPLAY_SCHEDULER__;
}

/**
 * The runtime seam: the canonical live Store is immutable by convention and
 * historical playback is namespaced by an opaque browser session. Route
 * handlers never call replay controls on the live Store.
 */
export class RuntimeRegistry {
  private readonly replays = new Map<string, ReplayRuntime>();

  constructor(readonly live: Store = getStore()) {}

  createSessionId() {
    return randomUUID();
  }

  getReplay(sessionId: string | null | undefined) {
    return sessionId ? this.replays.get(sessionId) : undefined;
  }

  async createReplay(sessionId: string, fixtureId: string) {
    let runtime = this.replays.get(sessionId);
    if (!runtime) {
      runtime = new ReplayRuntime(sessionId);
      this.replays.set(sessionId, runtime);
    }
    await runtime.load(fixtureId);
    return runtime;
  }

  resolve(sessionId?: string | null, fixtureId?: string) {
    const replay = this.getReplay(sessionId);
    if (replay && (!fixtureId || replay.state().fixtureId === fixtureId)) return replay.store;
    return this.live;
  }

  resolveMarket(sessionId: string | null | undefined, marketId: string) {
    const replay = this.getReplay(sessionId);
    if (replay?.store.getMarket(marketId)) {
      return { runtimeId: replay.runtimeId, store: replay.store };
    }
    return { runtimeId: "live" as const, store: this.live };
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __FWM_RUNTIME_REGISTRY__: RuntimeRegistry | undefined;
}

export function getRuntimeRegistry() {
  if (!globalThis.__FWM_RUNTIME_REGISTRY__) {
    globalThis.__FWM_RUNTIME_REGISTRY__ = new RuntimeRegistry(getStore());
  }
  return globalThis.__FWM_RUNTIME_REGISTRY__;
}

export function readCookie(req: Request, name: string) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const value = req.headers.get("cookie")?.match(new RegExp(`(?:^|;\\s*)${escaped}=([^;]+)`))?.[1];
  return value ? decodeURIComponent(value) : undefined;
}

export function demoIdentity(current?: string | null, requested?: string | null) {
  if (current) return current;
  if (requested && /^[1-9A-HJ-NP-Za-km-z]{24,64}$/.test(requested)) return requested;
  return `demo_${randomUUID()}`;
}
