"use client";

import { useState } from "react";
import clsx from "clsx";
import { postJson } from "./useApiData";
import type { ReplayStateDTO } from "@/lib/dto";

const SPEEDS = [1, 2, 4, 8];

export function ReplayControls({
  fixtureId,
  replay,
}: {
  fixtureId: string;
  replay: ReplayStateDTO | null;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const isActive = replay?.fixtureId === fixtureId;
  const playing = isActive && replay?.playing;
  const progress = isActive && replay?.totalEvents ? replay.cursor / replay.totalEvents : 0;

  async function act(action: string, extra: Record<string, unknown> = {}) {
    setBusy(action);
    try {
      await postJson("/api/admin/replay", { action, fixtureId, ...extra });
    } catch {
      /* surfaced via no-op; keep demo resilient */
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="card border-whistle/20 bg-whistle/5 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="chip border border-whistle/30 bg-whistle/10 text-whistle">
          ⏱ Demo replay
        </span>
        {playing ? (
          <button className="btn-ghost" onClick={() => act("pause")} disabled={!!busy}>
            ⏸ Pause
          </button>
        ) : (
          <button className="btn-primary" onClick={() => act("play")} disabled={!!busy}>
            ▶ {isActive && replay?.cursor ? "Resume" : "Play match"}
          </button>
        )}
        <button className="btn-ghost" onClick={() => act("step")} disabled={!!busy}>
          ⏭ Step
        </button>
        <button className="btn-ghost" onClick={() => act("rewind")} disabled={!!busy}>
          ↺ Rewind
        </button>

        <div className="ml-auto flex items-center gap-1">
          <span className="label mr-1">Speed</span>
          {SPEEDS.map((s) => (
            <button
              key={s}
              onClick={() => act("speed", { speed: s })}
              className={clsx(
                "rounded-md px-2 py-1 text-xs",
                isActive && replay?.speed === s
                  ? "bg-whistle/20 text-whistle"
                  : "text-chalk/50 hover:text-chalk",
              )}
            >
              {s}×
            </button>
          ))}
        </div>
      </div>

      <div className="mt-3">
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/5">
          <div
            className="h-full rounded-full bg-whistle/70 transition-all"
            style={{ width: `${Math.round(progress * 100)}%` }}
          />
        </div>
        <div className="mt-1 flex justify-between text-[11px] text-chalk/40">
          <span>
            {isActive ? `event ${replay?.cursor}/${replay?.totalEvents}` : "not started"}
          </span>
          <span>{isActive && replay?.finished ? "finished — ready to settle" : "drives live state from TxLINE-shaped log"}</span>
        </div>
      </div>
      <p className="mt-2 text-[11px] text-chalk/40">
        Replay feeds the app a captured TxLINE-shaped match so the full predict → lock → settle loop
        is demoable without waiting on a live match.
      </p>
    </div>
  );
}
