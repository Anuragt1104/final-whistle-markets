"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLive } from "./LiveProvider";

interface ApiResult<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  refetch: () => void;
}

/**
 * Fetch `path` and automatically re-fetch whenever the live store version
 * changes. Pass `path = null` to skip fetching (e.g. waiting on a wallet).
 */
export function useApiData<T>(path: string | null): ApiResult<T> {
  const { event } = useLive();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(!!path);
  const abortRef = useRef<AbortController | null>(null);

  const run = useCallback(async () => {
    // Abort any in-flight request first, including when path becomes null
    // (e.g. wallet disconnect) so a stale response can't overwrite state.
    abortRef.current?.abort();
    if (!path) {
      setData(null);
      setLoading(false);
      return;
    }
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const res = await fetch(path, { signal: ac.signal, cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error ?? `Request failed (${res.status})`);
      setData(json);
      setError(null);
    } catch (e: any) {
      if (e?.name !== "AbortError") setError(e?.message ?? "Request failed");
    } finally {
      setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    run();
    return () => abortRef.current?.abort();
  }, [run]);

  useEffect(() => {
    if (!event || !path) return;
    const patch = event.patch;
    setData((current: any) => {
      if (!current) return current;
      if (path === "/api/fixtures" && patch.fixture) {
        return {
          ...current,
          source: patch.source ?? current.source,
          fixtures: (current.fixtures ?? []).map((fixture: any) => fixture.fixtureId === event.fixtureId
            ? { ...fixture, ...patch.fixture, markets: patch.markets ?? fixture.markets }
            : fixture),
        };
      }
      if (path.startsWith("/api/fixtures/") && patch.fixture && current.fixture?.fixtureId === event.fixtureId) {
        const markets = patch.markets
          ?? (patch.market ? (current.markets ?? []).map((market: any) => market.marketId === patch.market?.marketId ? patch.market : market) : current.markets);
        const timeline = patch.timelineEvent
          ? [patch.timelineEvent, ...(current.timeline ?? []).filter((item: any) => !(
            item.action === patch.timelineEvent?.action
            && item.minute === patch.timelineEvent?.minute
            && item.participant === patch.timelineEvent?.participant
          ))].slice(0, 80)
          : current.timeline;
        return {
          ...current,
          fixture: { ...current.fixture, ...patch.fixture },
          markets,
          timeline,
          replay: patch.replay ?? current.replay,
          curator: patch.curator ?? current.curator,
          news: patch.news ?? current.news,
        };
      }
      if (path === "/api/demo" && patch.replay) return { ...current, demo: patch.replay };
      return current;
    });
    if (event.topic === "trade" && (path.startsWith("/api/positions") || path.startsWith("/api/portfolio"))) void run();
  }, [event, path, run]);

  return { data, error, loading, refetch: run };
}

/** POST helper that returns parsed JSON or throws with the API error message. */
export async function postJson<T = any>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.error ?? `Request failed (${res.status})`);
  return json as T;
}
