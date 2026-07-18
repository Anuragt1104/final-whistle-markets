"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { postJson, useApiData } from "./useApiData";

export interface ReplayCassetteSummary {
  fixtureId: string;
  homeTeam: string;
  awayTeam: string;
  finalScore: { home: number; away: number };
  durationMinutes: number;
  eventCount: number;
  highlights: string[];
  capturedAt: string;
  hash: string;
}

export function ReplayVault({ compact = false }: { compact?: boolean }) {
  const router = useRouter();
  const { data } = useApiData<{ cassettes: ReplayCassetteSummary[]; demo: { fixtureId: string | null } }>("/api/demo");
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load(fixtureId: string) {
    setLoading(fixtureId);
    setError(null);
    try {
      await postJson("/api/demo", { action: "start", fixtureId });
      router.push(`/matches/${fixtureId}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Replay could not be loaded");
      setLoading(null);
    }
  }

  return (
    <section className="vault-section" aria-labelledby="replay-vault-title">
      <div className="section-rule">
        <div>
          <span className="eyebrow">CAPTURED / CREDENTIAL-FREE</span>
          <h2 id="replay-vault-title">REPLAY VAULT</h2>
        </div>
        <p>Four real TxLINE historical streams. One deterministic engine.</p>
      </div>
      <div className={compact ? "vault-grid vault-grid-compact" : "vault-grid"}>
        {(data?.cassettes ?? []).map((cassette, index) => (
          <button
            key={cassette.fixtureId}
            className="cassette"
            type="button"
            disabled={loading !== null}
            onClick={() => load(cassette.fixtureId)}
          >
            <span className="cassette-index">RV-{String(index + 1).padStart(2, "0")}</span>
            <span className="cassette-score">
              <span>{cassette.homeTeam}</span>
              <strong>{cassette.finalScore.home}</strong>
              <i>—</i>
              <strong>{cassette.finalScore.away}</strong>
              <span>{cassette.awayTeam}</span>
            </span>
            <span className="cassette-meta">
              <span>{cassette.durationMinutes} MIN CASSETTE</span>
              <span>{cassette.eventCount} NORMALIZED EVENTS</span>
              <span>ID {cassette.fixtureId}</span>
            </span>
            <span className="cassette-highlights">{cassette.highlights.join(" / ")}</span>
            <span className="cassette-action">
              {loading === cassette.fixtureId ? "LOADING STREAM…" : "WATCH MARKETS COME ALIVE"}
            </span>
            <span className="cassette-hash">SHA {cassette.hash.slice(0, 12)}</span>
          </button>
        ))}
        {!data && [0, 1, 2, 3].map((item) => <div className="cassette cassette-loading" key={item} />)}
      </div>
      {error && <p className="error-line">{error}</p>}
    </section>
  );
}
