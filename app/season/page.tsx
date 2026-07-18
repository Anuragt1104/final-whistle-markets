"use client";

import { useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { useApiData, postJson } from "@/components/useApiData";
import { useWallet } from "@/components/WalletProvider";
import { Spinner, TickerPrice, StatusBadge } from "@/components/ui";
import { formatCents, formatVolume } from "@/lib/format";
import type { MarketDTO } from "@/lib/dto";

export default function SeasonPage() {
  const { wallet, connect, connected } = useWallet();
  const { data, loading, refetch } = useApiData<{ markets: MarketDTO[] }>("/api/macro");
  const [busy, setBusy] = useState<string | null>(null);
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [amount, setAmount] = useState(25);
  const [msg, setMsg] = useState<string | null>(null);

  const markets = data?.markets ?? [];
  const winner = markets.find((m) => m.template === "tournament_winner");
  const finals = markets.filter((m) => m.template === "make_final");

  async function buy(marketId: string, outcome: string) {
    if (!wallet) return connect();
    setBusy(marketId);
    setMsg(null);
    try {
      await postJson("/api/trade", { marketId, wallet, outcome, side: "buy", amount });
      setMsg(`Bought ${formatCents(0)} — position opened`);
      refetch();
    } catch (e: any) {
      setMsg(e?.message ?? "Trade failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-whistle/30 bg-whistle/10 px-3 py-2 text-sm text-whistle">
        Experimental — not on the judged path. Use{" "}
        <Link href="/demo" className="underline">
          Judge Demo
        </Link>{" "}
        for odds → events → settlement → receipt.
      </div>
      <section className="card overflow-hidden">
        <div className="bg-gradient-to-br from-night-700/50 to-transparent p-5">
          <h1 className="display text-3xl leading-none">
            SEASON <span className="text-board-400">LADDER</span>
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-muted">
            Macro markets for the whole tournament — World Cup winner and who makes the Final.
            Long-duration skin in the game so you come back on quiet days. Settles when the
            tournament ends (demo: keeper can declare).
          </p>
          <div className="mt-3 flex gap-2">
            <Link href="/whistleboard" className="chip border border-board-500/30 bg-board-500/10 text-board-400">
              Whistleboard →
            </Link>
            <Link href="/squads" className="chip border border-sky-500/25 bg-sky-500/10 text-sky-300">
              Fan squads →
            </Link>
          </div>
        </div>
      </section>

      {loading && !data && (
        <div className="flex items-center gap-2 text-muted">
          <Spinner /> Loading season markets…
        </div>
      )}

      {winner && (
        <section className="card p-5">
          <div className="flex items-center justify-between">
            <h2 className="display text-xl text-board-400">{winner.title}</h2>
            <StatusBadge status={winner.status} />
          </div>
          <p className="mt-1 text-xs text-muted">{winner.ruleText}</p>
          <div className="mt-2 text-[11px] text-muted">Vol {formatVolume(winner.volume)}</div>
          <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {winner.outcomes.map((o) => {
              const price = winner.prices[o.id] ?? 0;
              const isSel = selected[winner.marketId] === o.id;
              return (
                <button
                  key={o.id}
                  disabled={!winner.tradable}
                  onClick={() =>
                    setSelected((s) => ({
                      ...s,
                      [winner.marketId]: isSel ? "" : o.id,
                    }))
                  }
                  className={clsx(
                    "rounded-xl border px-3 py-2.5 text-left transition",
                    isSel ? "border-grass-400 bg-grass-500/10" : "border-white/10 hover:border-white/25",
                    winner.winningOutcome === o.id && "border-grass-500/50 bg-grass-500/10",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium">{o.label}</span>
                    <span className="font-bold">
                      <TickerPrice price={price} />
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
          {selected[winner.marketId] && winner.tradable && (
            <div className="mt-3 flex items-center gap-2">
              <input
                type="number"
                min={1}
                value={amount}
                onChange={(e) => setAmount(Number(e.target.value))}
                className="w-20 rounded-lg border border-white/10 bg-pitch-800 px-2 py-1.5 text-sm"
              />
              {connected ? (
                <button
                  className="btn-primary"
                  disabled={!!busy}
                  onClick={() => buy(winner.marketId, selected[winner.marketId])}
                >
                  {busy === winner.marketId ? <Spinner /> : `Buy ${winner.outcomes.find((o) => o.id === selected[winner.marketId])?.label}`}
                </button>
              ) : (
                <button className="btn-primary" onClick={connect}>
                  Connect
                </button>
              )}
            </div>
          )}
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Make the Final</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {finals.map((m) => (
            <div key={m.marketId} className="card p-4">
              <div className="flex items-start justify-between gap-2">
                <h3 className="font-semibold">{m.title}</h3>
                <StatusBadge status={m.status} />
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {m.outcomes.map((o) => (
                  <button
                    key={o.id}
                    disabled={!m.tradable || !!busy}
                    onClick={() => buy(m.marketId, o.id)}
                    className={clsx(
                      "rounded-xl border px-2 py-2 text-center",
                      o.id === "yes"
                        ? "border-grass-500/30 bg-grass-500/10"
                        : "border-hot-400/30 bg-hot-400/10",
                    )}
                  >
                    <div className="text-xs font-bold">{o.label}</div>
                    <div className="text-lg font-bold">
                      <TickerPrice price={m.prices[o.id] ?? 0} />
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      {msg && <p className="text-xs text-grass-300">{msg}</p>}
    </div>
  );
}
