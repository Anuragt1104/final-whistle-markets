"use client";

import { useState } from "react";
import Link from "next/link";
import { useApiData, postJson } from "@/components/useApiData";
import { useWallet } from "@/components/WalletProvider";
import { StatusBadge, Spinner, Mono } from "@/components/ui";
import type { KeeperItemDTO, SourceStatusDTO } from "@/lib/dto";

interface KeeperResponse {
  queue: KeeperItemDTO[];
  source: SourceStatusDTO;
}

export default function KeeperPage() {
  const { wallet } = useWallet();
  const { data, loading } = useApiData<KeeperResponse>("/api/keeper");
  const [busy, setBusy] = useState<string | null>(null);
  const [errs, setErrs] = useState<Record<string, string>>({});

  async function settle(marketId: string) {
    setBusy(marketId);
    setErrs((e) => ({ ...e, [marketId]: "" }));
    try {
      await postJson(`/api/markets/${marketId}/settle`, wallet ? { wallet } : {});
    } catch (e: any) {
      setErrs((prev) => ({ ...prev, [marketId]: e?.message ?? "Settlement failed" }));
    } finally {
      setBusy(null);
    }
  }

  async function settleAll() {
    if (!data) return;
    for (const item of data.queue) {
      if (item.matchFinal) await settle(item.marketId);
    }
  }

  const queue = data?.queue ?? [];

  return (
    <div className="space-y-5">
      <section className="card p-5">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-bold">Keeper dashboard</h1>
          {loading && <Spinner />}
        </div>
        <p className="mt-1 max-w-2xl text-sm text-chalk/60">
          Permissionless settlement. Any keeper can fetch the TxLINE score proof for a final match
          and settle its markets — no admin authority required. Tip keepers from the proof receipt
          after they settle (Solana culture). Settlement mode:{" "}
          <span className="text-grass-300">
            {data?.source.settlementMode === "on_chain" ? "on-chain validateStat CPI" : "off-chain verify → on-chain path ready"}
          </span>
          . Program <Mono>{data?.source.fwmProgramId?.slice(0, 8)}…</Mono>
        </p>
        {data?.source && (
          <div className="mt-3 flex flex-wrap gap-2 text-xs">
            <span className="chip border border-white/10 bg-white/5 text-chalk/70">
              Proof source: {data.source.mode === "live" ? "TxLINE live" : "TxLINE replay"}
            </span>
            <span className="chip border border-white/10 bg-white/5 text-chalk/70">
              Mode: {data.source.settlementMode === "on_chain" ? "on-chain validateStat CPI" : "off-chain verify"}
            </span>
            <span className="chip border border-white/10 bg-white/5 text-chalk/70">
              Txoracle: <Mono className="ml-1">{data.source.txoracleProgramId.slice(0, 8)}…</Mono>
            </span>
          </div>
        )}
      </section>

      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-chalk/60">
          Settlement queue ({queue.length})
        </h2>
        {queue.some((q) => q.matchFinal) && (
          <button className="btn-ghost" onClick={settleAll} disabled={!!busy}>
            Settle all ready
          </button>
        )}
      </div>

      {queue.length === 0 ? (
        <div className="card p-8 text-center text-sm text-chalk/50">
          Nothing to settle right now. When a match goes final its markets appear here.
          <div className="mt-2">
            <Link href="/" className="text-grass-400 hover:underline">
              Run a match replay →
            </Link>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {queue.map((item) => (
            <div key={item.marketId} className="card p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold">{item.title}</span>
                    <StatusBadge status={item.status} />
                  </div>
                  <Link
                    href={`/matches/${item.fixtureId}`}
                    className="text-xs text-chalk/50 hover:text-chalk"
                  >
                    {item.matchName}
                  </Link>
                  <p className="mt-1 text-xs text-chalk/50">{item.ruleText}</p>
                </div>
                <button
                  className="btn-primary"
                  onClick={() => settle(item.marketId)}
                  disabled={!item.matchFinal || busy === item.marketId}
                  title={item.matchFinal ? "Fetch TxLINE proof and settle" : "Match is not final yet"}
                >
                  {busy === item.marketId ? <Spinner /> : item.matchFinal ? "Fetch proof & settle" : "Awaiting final"}
                </button>
              </div>

              <div className="mt-3 rounded-lg bg-pitch-900/50 p-3">
                <div className="label">Predicate</div>
                <Mono className="text-chalk/80">{item.predicateCanonical}</Mono>
                <div className="mt-2 grid gap-1 sm:grid-cols-2">
                  {item.statKeys.map((s) => (
                    <div key={s.key} className="flex items-center justify-between text-xs">
                      <span className="text-chalk/50">
                        statKey <Mono>{s.key}</Mono> · {s.label}
                      </span>
                      <span className="font-semibold tabular-nums">
                        {s.value !== undefined ? s.value : "—"}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {(item.error || errs[item.marketId]) && (
                <p className="mt-2 text-xs text-orange-300">
                  {errs[item.marketId] || item.error}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
