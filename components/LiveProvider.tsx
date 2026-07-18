"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { ExchangeEventDTO, ReplayStateDTO, SourceStatusDTO } from "@/lib/dto";

interface LiveState {
  revision: number;
  runtimeId: string;
  replay: ReplayStateDTO | null;
  source: SourceStatusDTO | null;
  connected: boolean;
  event: ExchangeEventDTO | null;
}

const initial: LiveState = { revision: 0, runtimeId: "live", replay: null, source: null, connected: false, event: null };
const LiveCtx = createContext<LiveState>(initial);

export function LiveProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<LiveState>(initial);
  const lastEventId = useRef(0);

  useEffect(() => {
    const es = new EventSource("/api/stream");
    es.addEventListener("open", () => setState((current) => ({ ...current, connected: true })));
    es.addEventListener("snapshot", (raw) => {
      try {
        const data = JSON.parse((raw as MessageEvent).data);
        setState((current) => ({ ...current, ...data, connected: true }));
      } catch { /* malformed snapshot */ }
    });
    es.addEventListener("exchange", (raw) => {
      try {
        const event = JSON.parse((raw as MessageEvent).data) as ExchangeEventDTO;
        if (event.eventId <= lastEventId.current) return;
        lastEventId.current = event.eventId;
        setState((current) => ({
          ...current,
          revision: event.revision,
          runtimeId: event.runtimeId,
          replay: event.patch.replay ?? current.replay,
          source: event.patch.source ?? current.source,
          connected: true,
          event,
        }));
      } catch { /* malformed event */ }
    });
    es.addEventListener("error", () => setState((current) => ({ ...current, connected: false })));
    return () => es.close();
  }, []);

  return <LiveCtx.Provider value={state}>{children}</LiveCtx.Provider>;
}

export function useLive() { return useContext(LiveCtx); }
