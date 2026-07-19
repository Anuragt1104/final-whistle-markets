import type { RuntimeId } from "./runtime";

export type ExchangeTopic = "scoreboard" | "market" | "graph" | "trade" | "replay" | "proof" | "source" | "state";

export interface StoreChange {
  topic: ExchangeTopic;
  fixtureId?: string;
  marketId?: string;
  walletId?: string;
  seq?: number;
  material?: boolean;
}

export interface ExchangeEvent extends StoreChange {
  eventId: number;
  runtimeId: RuntimeId;
  revision: number;
  occurredAt: number;
}

type Subscriber = (event: ExchangeEvent) => void;

/** Sequenced, runtime-scoped event log with 100ms-style low-value coalescing. */
export class ScopedEventHub {
  private nextId = 1;
  private revision = new Map<RuntimeId, number>();
  private history = new Map<RuntimeId, ExchangeEvent[]>();
  private subscribers = new Map<RuntimeId, Set<Subscriber>>();
  private pending = new Map<string, StoreChange & { runtimeId: RuntimeId; timer: NodeJS.Timeout }>();

  constructor(private readonly capacity = 512, private readonly coalesceMs = 100) {}

  publish(runtimeId: RuntimeId, change: StoreChange) {
    if (change.material !== false) return this.emit(runtimeId, change);
    const key = `${runtimeId}:${change.fixtureId ?? "_"}:${change.topic}`;
    const existing = this.pending.get(key);
    if (existing) {
      Object.assign(existing, change);
      return;
    }
    const pending = { ...change, runtimeId, timer: undefined as unknown as NodeJS.Timeout };
    pending.timer = setTimeout(() => {
      this.pending.delete(key);
      const { timer: _timer, runtimeId: pendingRuntime, ...latest } = pending;
      this.emit(pendingRuntime, latest);
    }, this.coalesceMs);
    pending.timer.unref?.();
    this.pending.set(key, pending);
  }

  private emit(runtimeId: RuntimeId, change: StoreChange) {
    const revision = (this.revision.get(runtimeId) ?? 0) + 1;
    this.revision.set(runtimeId, revision);
    const event: ExchangeEvent = {
      ...change,
      eventId: this.nextId++,
      runtimeId,
      revision,
      occurredAt: Date.now(),
    };
    const events = this.history.get(runtimeId) ?? [];
    events.push(event);
    if (events.length > this.capacity) events.splice(0, events.length - this.capacity);
    this.history.set(runtimeId, events);
    for (const subscriber of this.subscribers.get(runtimeId) ?? []) subscriber(event);
    return event;
  }

  subscribe(runtimeId: RuntimeId, subscriber: Subscriber) {
    const subscribers = this.subscribers.get(runtimeId) ?? new Set<Subscriber>();
    subscribers.add(subscriber);
    this.subscribers.set(runtimeId, subscribers);
    return () => {
      subscribers.delete(subscriber);
      if (!subscribers.size) this.subscribers.delete(runtimeId);
    };
  }

  since(runtimeId: RuntimeId, eventId: number) {
    return (this.history.get(runtimeId) ?? []).filter((event) => event.eventId > eventId);
  }

  latestRevision(runtimeId: RuntimeId) {
    return this.revision.get(runtimeId) ?? 0;
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __FWM_EVENT_HUB__: ScopedEventHub | undefined;
}

export function getEventHub() {
  if (!globalThis.__FWM_EVENT_HUB__) globalThis.__FWM_EVENT_HUB__ = new ScopedEventHub();
  return globalThis.__FWM_EVENT_HUB__;
}
