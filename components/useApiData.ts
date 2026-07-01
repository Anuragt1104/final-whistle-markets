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
  const { version } = useLive();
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
    // re-run on path and on every live version bump
  }, [run, version]);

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
