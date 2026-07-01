"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { useWallet } from "./WalletProvider";
import { postJson } from "./useApiData";
import { StatusBadge, Spinner } from "./ui";
import { formatPct, formatUsdc } from "@/lib/format";
import type { MarketDTO, PositionDTO } from "@/lib/dto";

export function MarketCard({
  market,
  myPositions,
}: {
  market: MarketDTO;
  myPositions: PositionDTO[];
}) {
  const { wallet, connected, connect } = useWallet();
  const [selected, setSelected] = useState<string | null>(null);
  const [amount, setAmount] = useState<number>(50);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // Auto-dismiss transient messages so they don't linger across live (SSE) updates.
  useEffect(() => {
    if (!msg && !err) return;
    const t = setTimeout(() => {
      setMsg(null);
      setErr(null);
    }, 4000);
    return () => clearTimeout(t);
  }, [msg, err]);

  const settled = market.status === "settled";
  const canSettle = market.status === "settlement_ready" || market.status === "proof_pending";

  async function placeBet() {
    if (!wallet || !selected) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await postJson("/api/positions", {
        marketId: market.marketId,
        wallet,
        outcome: selected,
        amount,
      });
      setMsg(`Position placed: ${amount} mUSDC on "${labelFor(selected)}"`);
      setSelected(null);
    } catch (e: any) {
      setErr(e?.message ?? "Failed to place position");
    } finally {
      setBusy(false);
    }
  }

  async function settle() {
    setBusy(true);
    setErr(null);
    try {
      await postJson(`/api/markets/${market.marketId}/settle`, {});
    } catch (e: any) {
      setErr(e?.message ?? "Settlement failed");
    } finally {
      setBusy(false);
    }
  }

  async function claim(positionId: string) {
    if (!wallet) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await postJson<{ payout: number }>("/api/claim", { positionId, wallet });
      setMsg(`Claimed ${formatUsdc(res.payout)} mUSDC`);
    } catch (e: any) {
      setErr(e?.message ?? "Claim failed");
    } finally {
      setBusy(false);
    }
  }

  function labelFor(id: string) {
    return market.outcomes.find((o) => o.id === id)?.label ?? id;
  }

  const myByOutcome: Record<string, number> = {};
  for (const p of myPositions) myByOutcome[p.outcome] = (myByOutcome[p.outcome] ?? 0) + p.amount;
  const winningPositions = myPositions.filter((p) => p.claimStatus === "won");

  return (
    <div className="card p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold leading-tight">{market.title}</h3>
          <p className="mt-0.5 text-xs text-chalk/50">{market.ruleText}</p>
        </div>
        <StatusBadge status={market.status} />
      </div>

      {/* Outcomes */}
      <div className="mt-3 space-y-2">
        {market.outcomes.map((o) => {
          const prob = market.impliedProbs[o.id] ?? 0;
          const pool = market.pools[o.id] ?? 0;
          const isWinner = settled && market.winningOutcome === o.id;
          const isSelected = selected === o.id;
          const mine = myByOutcome[o.id] ?? 0;
          return (
            <button
              key={o.id}
              disabled={!market.entryOpen || settled || canSettle}
              onClick={() => setSelected(isSelected ? null : o.id)}
              className={clsx(
                "relative w-full overflow-hidden rounded-xl border px-3 py-2 text-left transition",
                isWinner
                  ? "border-grass-500/50 bg-grass-500/10"
                  : isSelected
                    ? "border-grass-400 bg-grass-500/10"
                    : "border-white/10 hover:border-white/20",
                (!market.entryOpen || settled || canSettle) && "cursor-default opacity-90",
              )}
            >
              <div
                className="absolute inset-y-0 left-0 bg-white/[0.04]"
                style={{ width: `${prob * 100}%` }}
              />
              <div className="relative flex items-center justify-between">
                <span className="flex items-center gap-2 font-medium">
                  {isWinner && <span className="text-grass-400">✓</span>}
                  {o.label}
                  {mine > 0 && (
                    <span className="chip bg-white/5 text-[10px] text-chalk/60">
                      you: {formatUsdc(mine)}
                    </span>
                  )}
                </span>
                <span className="flex items-center gap-3 text-sm">
                  <span className="tabular-nums text-chalk/80">{formatPct(prob)}</span>
                  <span className="mono text-chalk/40">{formatUsdc(pool)}</span>
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Entry */}
      {selected && market.entryOpen && (
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-white/10 bg-pitch-900/50 p-2">
          <div className="flex items-center gap-1">
            <input
              type="number"
              min={1}
              value={amount}
              onChange={(e) => setAmount(Math.max(1, Number(e.target.value)))}
              className="w-20 rounded-lg border border-white/10 bg-pitch-800 px-2 py-1.5 text-sm outline-none focus:border-grass-400"
            />
            <span className="text-xs text-chalk/50">mUSDC</span>
          </div>
          {connected ? (
            <button className="btn-primary ml-auto" onClick={placeBet} disabled={busy}>
              {busy ? <Spinner /> : `Back "${labelFor(selected)}"`}
            </button>
          ) : (
            <button className="btn-primary ml-auto" onClick={connect}>
              Connect to predict
            </button>
          )}
        </div>
      )}

      {/* Locked / not-open hint */}
      {!market.entryOpen && !settled && !canSettle && (
        <p className="mt-3 text-xs text-chalk/40">Entry closed — market is {market.status}.</p>
      )}

      {/* Settle */}
      {canSettle && (
        <div className="mt-3 rounded-xl border border-sky-500/20 bg-sky-500/5 p-3">
          <p className="text-xs text-chalk/60">
            Match is final. Anyone can settle this market from the TxLINE proof.
          </p>
          <button className="btn-primary mt-2 w-full" onClick={settle} disabled={busy}>
            {busy ? <Spinner /> : "⚖ Settle from TxLINE proof"}
          </button>
        </div>
      )}

      {/* Settled summary + claims */}
      {settled && (
        <div className="mt-3 space-y-2 rounded-xl border border-grass-500/20 bg-grass-500/5 p-3">
          <div className="flex items-center justify-between text-sm">
            <span className="text-chalk/60">
              Winner: <span className="font-semibold text-grass-300">{labelFor(market.winningOutcome!)}</span>
            </span>
            {market.settlementReceiptId && (
              <Link href={`/receipts/${market.marketId}`} className="text-grass-400 hover:underline">
                View proof receipt →
              </Link>
            )}
          </div>
          {winningPositions.length > 0 && (
            <div className="space-y-1.5">
              {winningPositions.map((p) => (
                <div
                  key={p.positionId}
                  className="flex items-center justify-between rounded-lg bg-pitch-900/50 px-2 py-1.5 text-sm"
                >
                  <span className="text-chalk/70">
                    {formatUsdc(p.amount)} → <span className="text-grass-300">{formatUsdc(p.payout ?? 0)} mUSDC</span>
                  </span>
                  {p.claimStatus === "claimed" ? (
                    <span className="chip bg-white/5 text-[10px] text-chalk/50">claimed</span>
                  ) : (
                    <button
                      className="btn-primary px-3 py-1 text-xs"
                      onClick={() => claim(p.positionId)}
                      disabled={busy}
                    >
                      Claim
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {msg && <p className="mt-2 text-xs text-grass-300">{msg}</p>}
      {err && <p className="mt-2 text-xs text-red-300">{err}</p>}
    </div>
  );
}
