"use client";

import { useState } from "react";
import clsx from "clsx";
import { postJson } from "./useApiData";
import type { ReplayStateDTO } from "@/lib/dto";

const SPEEDS = [1, 2, 4, 8];
const VAULT_FIXTURES = new Set(["18192996", "18202701", "18193785", "18222446"]);

export function ReplayControls({
  fixtureId,
  replay,
}: {
  fixtureId: string;
  replay: ReplayStateDTO | null;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const vault = VAULT_FIXTURES.has(fixtureId);
  const isActive = vault || replay?.fixtureId === fixtureId;
  const playing = isActive && replay?.playing;
  const progress = isActive && replay?.totalEvents ? replay.cursor / replay.totalEvents : 0;

  async function act(action: string, extra: Record<string, unknown> = {}) {
    setBusy(action);
    try {
      await postJson(vault ? "/api/demo" : "/api/admin/replay", {
        action: vault && action === "rewind" ? "reset" : action,
        fixtureId,
        steps: vault && action === "step" ? 1 : undefined,
        ...extra,
      });
    } catch {
      /* surfaced via no-op; keep demo resilient */
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="replay-command">
      <div className="replay-command-actions">
        <span className="replay-mode">
          DEMO REPLAY
        </span>
        {playing ? (
          <button className="btn-ghost" onClick={() => act("pause")} disabled={!!busy}>
            PAUSE
          </button>
        ) : (
          <button className="btn-primary" onClick={() => act("play")} disabled={!!busy}>
            {isActive && replay?.cursor ? "RESUME" : "PLAY MATCH"}
          </button>
        )}
        <button className="btn-ghost" onClick={() => act("step")} disabled={!!busy}>
          STEP
        </button>
        <button className="btn-ghost" onClick={() => act("rewind")} disabled={!!busy}>
          REWIND
        </button>

        <div className="replay-speed">
          <span className="label">Speed</span>
          {SPEEDS.map((s) => (
            <button
              key={s}
              onClick={() => act("speed", { speed: s })}
              className={clsx(
                "replay-speed-button",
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

      <div className="replay-progress">
        <div>
          <div
            className="replay-progress-fill"
            style={{ width: `${Math.round(progress * 100)}%` }}
          />
        </div>
        <p>
          <span>
            {isActive ? `event ${replay?.cursor}/${replay?.totalEvents}` : "not started"}
          </span>
          <span>{isActive && replay?.finished ? "finished — ready to settle" : "drives live state from TxLINE-shaped log"}</span>
        </p>
      </div>
      <p className="replay-note">
        Replay feeds the app a captured TxLINE-shaped match so the full predict → lock → settle loop
        is demoable without waiting on a live match.
      </p>
    </div>
  );
}
