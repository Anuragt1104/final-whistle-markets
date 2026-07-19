"use client";

import { useState } from "react";
import clsx from "clsx";
import { postJson } from "./useApiData";
import type { ReplayStateDTO } from "@/lib/dto";
import type { AdvanceToCheckpointResult, ReplayCheckpoint } from "@/lib/replayCheckpoints";

const SPEEDS = [1, 2, 4, 8];
const VAULT_FIXTURES = new Set(["18192996", "18202701", "18193785", "18222446"]);

export function ReplayControls({
  fixtureId,
  replay,
  currentSeq,
  meta,
  onCheckpointApplied,
}: {
  fixtureId: string;
  replay: ReplayStateDTO | null;
  currentSeq: number;
  meta: {
    capturedAt: string;
    hash: string;
    checkpoints: ReplayCheckpoint[];
    stablePriceAvailable: boolean;
  } | null;
  onCheckpointApplied?: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [checkpointValue, setCheckpointValue] = useState("");
  const [checkpointResult, setCheckpointResult] = useState<AdvanceToCheckpointResult | null>(null);
  const [controlError, setControlError] = useState<string | null>(null);
  const vault = VAULT_FIXTURES.has(fixtureId);
  const isActive = vault || replay?.fixtureId === fixtureId;
  const playing = isActive && replay?.playing;
  const progress = isActive && replay?.totalEvents ? replay.cursor / replay.totalEvents : 0;

  async function act(action: string, extra: Record<string, unknown> = {}) {
    setBusy(action);
    setControlError(null);
    try {
      const result = await postJson<AdvanceToCheckpointResult & { ok: boolean }>(vault ? "/api/demo" : "/api/admin/replay", {
        action: vault && action === "rewind" ? "reset" : action,
        fixtureId,
        steps: vault && action === "step" ? 1 : undefined,
        ...extra,
      });
      if (action === "advance_to_checkpoint") {
        setCheckpointResult(result);
        onCheckpointApplied?.();
      }
    } catch (cause) {
      setControlError(cause instanceof Error ? cause.message : "Replay control failed");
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
        {meta?.checkpoints.length ? (
          <label className="replay-checkpoint">
            <span>JUMP TO MOMENT</span>
            <select
              aria-label="Jump to replay moment"
              value={checkpointValue}
              disabled={!!busy}
              onChange={async (event) => {
                const checkpointId = event.target.value;
                if (!checkpointId) return;
                setCheckpointValue(checkpointId);
                await act("advance_to_checkpoint", { checkpointId });
                setCheckpointValue("");
              }}
            >
              <option value="" disabled>SELECT</option>
              {meta.checkpoints.map((checkpoint) => (
                <option key={checkpoint.id} value={checkpoint.id} disabled={checkpoint.cursor < (replay?.cursor ?? 0)}>
                  {checkpoint.label}{checkpoint.minute === null ? " / FT" : checkpoint.minute ? ` / ${checkpoint.minute}'` : ""}
                </option>
              ))}
            </select>
          </label>
        ) : null}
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
          <span>{isActive && replay?.finished ? "finished — ready to settle" : "drives replay state from captured TxLINE records"}</span>
        </p>
      </div>
      <p className="replay-note">
        Captured TxLINE historical score log. No generated events, odds, volume, or bot trades.
      </p>
      {meta && (
        <div className="replay-provenance" aria-label="Replay provenance">
          <strong>CAPTURED TXLINE EVENT DATA</strong>
          <span>FIXTURE {fixtureId}</span>
          <span>SEQ {currentSeq || "—"}</span>
          <span>CAPTURED {new Date(meta.capturedAt).toISOString().slice(0, 10)}</span>
          <span>SHA-256 {meta.hash.slice(0, 12)}</span>
          {!meta.stablePriceAvailable && <b>MODEL PRIOR — HISTORICAL STABLEPRICE UNAVAILABLE</b>}
          <b>TRADING: DURABLE MOCK-USDC APPLICATION LEDGER</b>
        </div>
      )}
      {checkpointResult && (
        <p className="replay-control-result" role="status">
          APPLIED {checkpointResult.appliedEvents} RECORDS / SEQ {checkpointResult.fromSeq ?? "START"} → {checkpointResult.toSeq} / CURSOR {checkpointResult.toCursor}
        </p>
      )}
      {controlError && <p className="error-line" role="alert">{controlError}</p>}
    </div>
  );
}
