"use client";

// The MOMENT card — the product's signature. When the feed fires (penalty,
// dangerous free kick, corner, VAR), this slams in like a broadcast lower-third:
// amber board edge, condensed banner, a draining clock, and two one-tap calls.
// It locks the instant the play resolves and stamps the result.

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import clsx from "clsx";
import { useWallet } from "./WalletProvider";
import { postJson } from "./useApiData";
import { Spinner, TickerPrice, CountdownBar } from "./ui";
import { formatUsdc } from "@/lib/format";
import type { MarketDTO, PositionDTO } from "@/lib/dto";

const STAKES = [5, 10, 25];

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
  const [stake, setStake] = useState(10);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 3500);
    return () => clearTimeout(t);
  }, [msg]);

  const live = market.tradable;
  const locked = market.status === "locked" || market.status === "proof_pending";
  const settled = market.status === "settled";
  const total =
    market.deadlineClockSec != null && market.openedClockSec != null
      ? Math.max(1, market.deadlineClockSec - market.openedClockSec)
      : 60;
  const remaining =
    market.deadlineClockSec != null ? Math.max(0, market.deadlineClockSec - nowClockSec) : null;

  // One tap = predict at the selected stake. No second step.
  async function predict(outcome: string) {
    if (!wallet) return connect();
    setBusy(outcome);
    try {
      const r = await postJson<{ shares: number }>("/api/trade", {
        marketId: market.marketId,
        wallet,
        outcome,
        side: "buy",
        amount: stake,
      });
      const label = market.outcomes.find((o) => o.id === outcome)?.label ?? outcome;
      setMsg(`You're on — ${r.shares.toFixed(1)}× ${label}`);
    } catch (e: any) {
      setMsg(e?.message ?? "Prediction failed");
    } finally {
      setBusy(null);
    }
  }

  async function redeem(id: string) {
    if (!wallet) return;
    setBusy("redeem");
    try {
      const r = await postJson<{ payout: number }>("/api/claim", { positionId: id, wallet });
      setMsg(`Paid out ${formatUsdc(r.payout)} mUSDC`);
    } catch (e: any) {
      setMsg(e?.message ?? "Payout failed");
    } finally {
      setBusy(null);
    }
  }

  const won = myPositions.filter((p) => p.claimStatus === "won");
  const held = myPositions.filter((p) => p.shares > 1e-6);
  const winLabel = market.outcomes.find((o) => o.id === market.winningOutcome)?.label;

  return (
    <motion.div
      layout
      initial={{ x: -36, skewX: -6, opacity: 0 }}
      animate={{ x: 0, skewX: 0, opacity: 1 }}
      exit={{ opacity: 0, scale: 0.95 }}
      transition={{ type: "spring", stiffness: 420, damping: 26 }}
      className={clsx(
        "relative w-[19rem] shrink-0 overflow-hidden rounded-2xl border p-3",
        settled
          ? "border-white/10 bg-night-800/70"
          : locked
            ? "border-board-500/50 bg-board-500/[0.07]"
            : "border-board-500/60 bg-night-800/90 shadow-moment board-sheen",
      )}
    >
      {/* banner */}
      <div className="flex items-start justify-between gap-2">
        <div className="display text-lg leading-none text-board-400">{market.title}</div>
        {live && remaining != null && (
          <span className="mono shrink-0 text-[11px] text-board-400">{remaining}s</span>
        )}
      </div>
      <div className="mt-1 text-sm font-medium text-chalk/85">{market.microQuestion}</div>

      {live && (
        <>
          {remaining != null && (
            <div className="mt-2">
              <CountdownBar remaining={remaining} total={total} />
            </div>
          )}
          <div className="mt-2.5 grid grid-cols-2 gap-2">
            {market.outcomes.map((o) => {
              const yes = o.id === "yes";
              return (
                <motion.button
                  key={o.id}
                  whileTap={{ scale: 0.94 }}
                  onClick={() => predict(o.id)}
                  disabled={!!busy}
                  className={clsx(
                    "rounded-xl border px-2 py-2.5 text-center transition",
                    yes
                      ? "border-grass-500/40 bg-grass-500/10 hover:bg-grass-500/20"
                      : "border-hot-400/40 bg-hot-400/10 hover:bg-hot-400/20",
                  )}
                >
                  <div className={clsx("text-sm font-bold", yes ? "text-grass-300" : "text-hot-300")}>
                    {busy === o.id ? <Spinner /> : o.label}
                  </div>
                  <div className="mt-0.5 text-lg font-bold text-chalk">
                    <TickerPrice price={market.prices[o.id] ?? 0.5} />
                  </div>
                </motion.button>
              );
            })}
          </div>
          <div className="mt-2 flex items-center justify-between">
            <div className="flex items-center gap-1">
              {STAKES.map((s) => (
                <button
                  key={s}
                  onClick={() => setStake(s)}
                  className={clsx(
                    "rounded-md px-2 py-0.5 text-[11px] tabular-nums",
                    stake === s ? "bg-board-500/20 text-board-400" : "text-muted hover:text-chalk",
                  )}
                >
                  ${s}
                </button>
              ))}
            </div>
            <span className="text-[10px] uppercase tracking-wide text-muted">one tap to call it</span>
          </div>
        </>
      )}

      {locked && (
        <div className="mt-3 flex items-center gap-2 text-sm font-semibold text-board-400">
          <span className="animate-board-flash">●</span> LOCKED — ball in flight
        </div>
      )}

      {settled && (
        <div className="mt-2.5">
          <motion.div
            initial={{ rotate: -8, scale: 1.4, opacity: 0 }}
            animate={{ rotate: -3, scale: 1, opacity: 1 }}
            transition={{ type: "spring", stiffness: 300, damping: 16 }}
            className={clsx(
              "display inline-block rounded-md border-2 px-2 py-0.5 text-xl",
              market.winningOutcome === "yes"
                ? "border-grass-400 text-grass-300"
                : "border-hot-400 text-hot-300",
            )}
          >
            {winLabel ?? (market.winningOutcome === "yes" ? "YES" : "NO")}
            {market.winningOutcome === "yes" ? " ✓" : " ✗"}
          </motion.div>
          {won.map((p) => (
            <button
              key={p.positionId}
              className="btn-primary mt-2 w-full px-3 py-1.5 text-xs"
              onClick={() => redeem(p.positionId)}
              disabled={!!busy || p.claimStatus === "claimed"}
            >
              {p.claimStatus === "claimed" ? "Paid ✓" : `Collect ${formatUsdc(p.payout ?? 0)} mUSDC`}
            </button>
          ))}
        </div>
      )}

      {held.length > 0 && !settled && (
        <div className="mt-2 text-[11px] text-muted">
          You: {held.map((p) => `${p.shares.toFixed(1)}× ${p.outcomeLabel}`).join(" · ")}
        </div>
      )}

      {msg && <div className="mt-1.5 text-[11px] text-chalk/70">{msg}</div>}
    </motion.div>
  );
}
