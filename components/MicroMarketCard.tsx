"use client";

import { useEffect, useState } from "react";
import clsx from "clsx";
import { useWallet } from "./WalletProvider";
import { postJson } from "./useApiData";
import { Spinner } from "./ui";
import { formatCents, formatUsdc } from "@/lib/format";
import type { MarketDTO, PositionDTO } from "@/lib/dto";

const QUICK = [5, 10, 25];

export function MicroMarketCard({
  market,
  myPositions,
  nowClockSec,
}: {
  market: MarketDTO;
  myPositions: PositionDTO[];
  nowClockSec: number;
}) {
  const { wallet, connected, connect } = useWallet();
  const [selected, setSelected] = useState<string | null>(null);
  const [amount, setAmount] = useState(10);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 3500);
    return () => clearTimeout(t);
  }, [msg]);

  const live = market.tradable; // status "live"
  const locked = market.status === "locked" || market.status === "proof_pending";
  const settled = market.status === "settled";
  const remaining =
    market.deadlineClockSec != null ? Math.max(0, market.deadlineClockSec - nowClockSec) : null;

  async function buy(outcome: string) {
    if (!wallet) return connect();
    setBusy(true);
    try {
      const r = await postJson<{ shares: number }>("/api/trade", {
        marketId: market.marketId,
        wallet,
        outcome,
        side: "buy",
        amount,
      });
      setMsg(`+${r.shares.toFixed(1)} ${outcome.toUpperCase()}`);
      setSelected(null);
    } catch (e: any) {
      setMsg(e?.message ?? "Trade failed");
    } finally {
      setBusy(false);
    }
  }

  async function redeem(id: string) {
    if (!wallet) return;
    setBusy(true);
    try {
      const r = await postJson<{ payout: number }>("/api/claim", { positionId: id, wallet });
      setMsg(`Redeemed ${formatUsdc(r.payout)} mUSDC`);
    } catch (e: any) {
      setMsg(e?.message ?? "Redeem failed");
    } finally {
      setBusy(false);
    }
  }

  const won = myPositions.filter((p) => p.claimStatus === "won");
  const yesP = market.prices.yes ?? 0.5;

  return (
    <div
      className={clsx(
        "relative w-72 shrink-0 overflow-hidden rounded-2xl border p-3 transition",
        settled
          ? "border-white/10 bg-pitch-800/60"
          : locked
            ? "border-whistle/30 bg-whistle/5"
            : "border-red-500/40 bg-red-500/[0.06] shadow-[0_0_24px_-8px_rgba(248,113,113,0.5)]",
      )}
    >
      {/* header */}
      <div className="flex items-center justify-between">
        <span
          className={clsx(
            "chip text-[10px]",
            live ? "bg-red-500/20 text-red-300" : locked ? "bg-whistle/15 text-whistle" : "bg-white/10 text-chalk/50",
          )}
        >
          {live && <span className="live-dot h-1.5 w-1.5 rounded-full bg-red-400" />}
          {live ? "LIVE MICRO" : locked ? "LOCKED" : "SETTLED"}
        </span>
        {live && remaining != null && (
          <span className="mono text-[11px] text-red-300">closes ~{remaining}s</span>
        )}
      </div>

      <div className="mt-1.5 text-sm font-semibold leading-tight">{market.microQuestion ?? market.title}</div>

      {/* live: Yes/No quick trade */}
      {live && (
        <>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {market.outcomes.map((o) => {
              const p = market.prices[o.id] ?? 0.5;
              const isSel = selected === o.id;
              return (
                <button
                  key={o.id}
                  onClick={() => setSelected(isSel ? null : o.id)}
                  className={clsx(
                    "rounded-xl border px-2 py-2 text-center transition",
                    o.id === "yes"
                      ? isSel ? "border-grass-400 bg-grass-500/20" : "border-grass-500/30 hover:bg-grass-500/10"
                      : isSel ? "border-red-400 bg-red-500/20" : "border-red-500/30 hover:bg-red-500/10",
                  )}
                >
                  <div className="text-[10px] uppercase tracking-wide text-chalk/50">{o.label}</div>
                  <div className="text-lg font-bold tabular-nums">{formatCents(p)}</div>
                </button>
              );
            })}
          </div>
          {selected && (
            <div className="mt-2 flex items-center gap-1.5">
              <div className="flex items-center rounded-lg border border-white/10 bg-pitch-900 px-1.5">
                <span className="text-chalk/40">$</span>
                <input
                  type="number"
                  min={1}
                  value={amount}
                  onChange={(e) => setAmount(Math.max(1, Number(e.target.value)))}
                  className="w-12 bg-transparent py-1 text-sm outline-none"
                />
              </div>
              {QUICK.map((q) => (
                <button
                  key={q}
                  onClick={() => setAmount(q)}
                  className={clsx("rounded-md px-1.5 py-1 text-[11px]", amount === q ? "bg-white/10" : "text-chalk/50")}
                >
                  {q}
                </button>
              ))}
              <button className="btn-primary ml-auto px-3 py-1 text-xs" onClick={() => buy(selected)} disabled={busy}>
                {busy ? <Spinner /> : connected ? "Buy" : "Connect"}
              </button>
            </div>
          )}
          {/* implied bar */}
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/5">
            <div className="h-full bg-grass-500/70" style={{ width: `${yesP * 100}%` }} />
          </div>
        </>
      )}

      {locked && (
        <div className="mt-2 flex items-center gap-2 text-sm text-whistle">
          <span className="live-dot">🔒</span> Locked — awaiting result
        </div>
      )}

      {settled && (
        <div className="mt-2">
          <div className={clsx("text-sm font-semibold", market.winningOutcome === "yes" ? "text-grass-300" : "text-red-300")}>
            Result: {market.winningOutcome === "yes" ? "✓ YES" : "✗ NO"}
          </div>
          {won.map((p) => (
            <button key={p.positionId} className="btn-primary mt-1 w-full px-3 py-1 text-xs" onClick={() => redeem(p.positionId)} disabled={busy || p.claimStatus === "claimed"}>
              {p.claimStatus === "claimed" ? "Redeemed ✓" : `Redeem ${formatUsdc(p.payout ?? 0)} mUSDC`}
            </button>
          ))}
        </div>
      )}

      {msg && <div className="mt-1.5 text-[11px] text-chalk/60">{msg}</div>}
    </div>
  );
}
