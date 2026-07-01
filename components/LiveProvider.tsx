"use client";

// One shared SSE connection to /api/stream. Exposes the current store `version`
// and replay state via context. Components re-fetch their data whenever the
// version changes — keeping every surface live without per-component sockets.

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { ReplayStateDTO } from "@/lib/dto";

interface LiveState {
  version: number;
  replay: ReplayStateDTO | null;
  connected: boolean;
}

const LiveCtx = createContext<LiveState>({ version: 0, replay: null, connected: false });

export function LiveProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<LiveState>({ version: 0, replay: null, connected: false });
  const esRef = useRef<EventSource | null>(null);

  useEffect(() => {
    const es = new EventSource("/api/stream");
    esRef.current = es;
    es.addEventListener("open", () => setState((s) => ({ ...s, connected: true })));
    es.addEventListener("state", (e) => {
      try {
        const data = JSON.parse((e as MessageEvent).data);
        setState((s) => ({ version: data.version ?? s.version, replay: data.replay ?? s.replay, connected: true }));
      } catch {
        /* ignore malformed */
      }
    });
    es.addEventListener("error", () => setState((s) => ({ ...s, connected: false })));
    return () => {
      es.close();
      esRef.current = null;
    };
  }, []);

  return <LiveCtx.Provider value={state}>{children}</LiveCtx.Provider>;
}

export function useLive(): LiveState {
  return useContext(LiveCtx);
}
