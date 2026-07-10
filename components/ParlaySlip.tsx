"use client";

import { useState } from "react";
import clsx from "clsx";
import { useWallet } from "./WalletProvider";
import { postJson } from "./useApiData";
import { Spinner } from "./ui";
import { formatCents } from "@/lib/format";
import type { MarketDTO } from "@/lib/dto";

interface LegPick {
  marketId: string;
  outcome: string;
  label: string;
  price: number;
}

/** Same-game parlay slip — 2–4 legs from one fixture (meso + Moments). */
export function ParlaySlip({
  markets,
  fixtureId,
}: {
  markets: MarketDTO[];
  fixtureId: string;
}) {
  const { wallet, connected, connect } = useWallet();
  const [legs, setLegs] = useState<LegPick[]>([]);
  const [stake, setStake] = useState(20);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const tradable = markets.filter((m) => m.tradable && m.kind !== "macro");

  function toggle(m: MarketDTO, outcome: string) {
    const price = m.prices[outcome] ?? 0;
    const label = `${m.title}: ${m.outcomes.find((o) => o.id === outcome)?.label ?? outcome}`;
    setLegs((prev) => {
      const exists = prev.find((l) => l.marketId === m.marketId);
      if (exists) {
        if (exists.outcome === outcome) return prev.filter((l) => l.marketId !== m.marketId);
        return prev.map((l) =>
          l.marketId === m.marketId ? { marketId: m.marketId, outcome, label, price } : l,
        );
      }
      if (prev.length >= 4) return prev;
      return [...prev, { marketId: m.marketId, outcome, label, price }];
    });
  }

  const combined = legs.reduce((a, l) => a * l.price, 1);
  const payout = combined > 0 ? stake / combined : 0;

  async function place() {
    if (!wallet) return connect();
    if (legs.length < 2) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await postJson<{ parlay: { potentialWhole: number } }>("/api/parlay", {
        wallet,
        fixtureId,
        legs: legs.map((l) => ({ marketId: l.marketId, outcome: l.outcome })),
        stake,
      });
      setMsg(`Parlay locked — pays $${r.parlay.potentialWhole.toFixed(0)} if all hit`);
      setLegs([]);
    } catch (e: any) {
      setMsg(e?.message ?? "Parlay failed");
    } finally {
      setBusy(false);
    }
  }

  if (tradable.length < 2) return null;

  return (
    <div className="card border-board-500/20 p-4">
      <div className="flex items-center justify-between">
        <h3 className="display text-lg text-board-400">SAME-GAME PARLAY</h3>
        <span className="text-[10px] uppercase tracking-wide text-muted">2–4 legs · OG-style</span>
      </div>
      <p className="mt-1 text-xs text-muted">
        Stack match markets and Moments. Combined price = product of ¢ prices. All must win.
      </p>

      <div className="mt-3 max-h-40 space-y-1 overflow-y-auto">
        {tradable.slice(0, 12).map((m) => (
          <div key={m.marketId} className="rounded-lg bg-white/[0.03] px-2 py-1.5">
            <div className="truncate text-[11px] text-muted">{m.title}</div>
            <div className="mt-1 flex flex-wrap gap-1">
              {m.outcomes.map((o) => {
                const on = legs.some((l) => l.marketId === m.marketId && l.outcome === o.id);
                return (
                  <button
                    key={o.id}
                    onClick={() => toggle(m, o.id)}
                    className={clsx(
                      "rounded-md border px-2 py-0.5 text-[11px]",
                      on
                        ? "border-grass-400/50 bg-grass-500/15 text-grass-300"
                        : "border-white/10 text-chalk/70 hover:border-white/25",
                    )}
                  >
                    {o.label} {formatCents(m.prices[o.id] ?? 0)}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {legs.length > 0 && (
        <div className="mt-3 rounded-xl border border-white/10 bg-pitch-900/50 p-3">
          <div className="space-y-1 text-xs">
            {legs.map((l) => (
              <div key={l.marketId} className="flex justify-between gap-2">
                <span className="truncate text-chalk/70">{l.label}</span>
                <span className="tabular-nums">{formatCents(l.price)}</span>
              </div>
            ))}
          </div>
          <div className="mt-2 flex items-center justify-between border-t border-white/5 pt-2 text-sm">
            <span>
              Combined <span className="font-bold text-board-400">{formatCents(combined)}</span>
            </span>
            <span>
              Pays <span className="font-bold text-grass-300">${payout.toFixed(0)}</span>
            </span>
          </div>
          <div className="mt-2 flex items-center gap-2">
            <input
              type="number"
              min={1}
              value={stake}
              onChange={(e) => setStake(Math.max(1, Number(e.target.value)))}
              className="w-20 rounded-lg border border-white/10 bg-pitch-800 px-2 py-1 text-sm"
            />
            {connected ? (
              <button
                className="btn-primary flex-1"
                disabled={busy || legs.length < 2}
                onClick={place}
              >
                {busy ? <Spinner /> : `Lock ${legs.length}-leg parlay`}
              </button>
            ) : (
              <button className="btn-primary flex-1" onClick={connect}>
                Connect
              </button>
            )}
          </div>
        </div>
      )}
      {msg && <p className="mt-2 text-xs text-grass-300">{msg}</p>}
    </div>
  );
}
