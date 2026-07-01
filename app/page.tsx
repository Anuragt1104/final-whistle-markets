"use client";

import { useApiData } from "@/components/useApiData";
import { FixtureCard } from "@/components/FixtureCard";
import { Spinner } from "@/components/ui";
import type { FixtureDTO, SourceStatusDTO } from "@/lib/dto";

interface FixturesResponse {
  fixtures: FixtureDTO[];
  source: SourceStatusDTO;
}

export default function LobbyPage() {
  const { data, loading, error } = useApiData<FixturesResponse>("/api/fixtures");

  return (
    <div className="space-y-6">
      <section className="card overflow-hidden">
        <div className="bg-gradient-to-br from-grass-600/20 to-transparent p-5">
          <h1 className="text-2xl font-bold tracking-tight">
            World Cup markets, settled by proof
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-chalk/70">
            Predict match results, goals and corners. Every market is created from a TxLINE
            fixture, updated by the TxLINE feed, and resolved from a verifiable TxLINE score proof.
            <span className="text-grass-400"> No black-box settlement — every payout has a receipt.</span>
          </p>
          {data?.source && (
            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
              <span className="chip border border-white/10 bg-white/5 text-chalk/70">
                Data: TxLINE {data.source.mode === "live" ? "live feed" : "replay"}
              </span>
              <span className="chip border border-white/10 bg-white/5 text-chalk/70">
                Settlement: {data.source.settlementMode === "on_chain" ? "on-chain CPI" : "off-chain proof verify"}
              </span>
              <span className="chip border border-white/10 bg-white/5 text-chalk/70">
                {data.source.cluster}
              </span>
            </div>
          )}
        </div>
      </section>

      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-chalk/60">Fixtures</h2>
          {loading && <Spinner />}
        </div>

        {error && (
          <div className="card border-red-500/20 bg-red-500/5 p-4 text-sm text-red-300">{error}</div>
        )}

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {data?.fixtures.map((f) => (
            <FixtureCard key={f.fixtureId} fixture={f} />
          ))}
        </div>

        {!loading && data?.fixtures.length === 0 && (
          <div className="card p-6 text-center text-sm text-chalk/50">No fixtures yet.</div>
        )}
      </section>
    </div>
  );
}
