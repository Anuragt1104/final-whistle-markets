"use client";

import Link from "next/link";
import { motion } from "framer-motion";
import clsx from "clsx";
import { useApiData, postJson } from "@/components/useApiData";
import { useWallet } from "@/components/WalletProvider";
import { Spinner, TickerPrice } from "@/components/ui";
import { formatUsdc, formatPnl } from "@/lib/format";
import type { PortfolioDTO } from "@/lib/dto";

export default function PortfolioPage() {
  const { wallet, connected, connect } = useWallet();
  const { data, loading, refetch } = useApiData<{ portfolio: PortfolioDTO }>(
    wallet ? `/api/portfolio?wallet=${wallet}` : null,
  );

  if (!connected) {
    return (
      <div className="card p-10 text-center">
        <h1 className="display text-3xl text-board-400">YOUR LOCKER</h1>
        <p className="mx-auto mt-2 max-w-sm text-sm text-muted">
          Connect to see your balance, open calls and winnings. New wallets start with
          5,000 mUSDC of play money.
        </p>
        <button className="btn-primary mt-5" onClick={connect}>Connect wallet</button>
      </div>
    );
  }

  const p = data?.portfolio;
  const open = p?.positions.filter((x) => x.claimStatus === "open" || x.claimStatus === "won") ?? [];
  const redeemable = p?.positions.filter((x) => x.claimStatus === "won") ?? [];

  async function redeem(positionId: string) {
    if (!wallet) return;
    try {
      await postJson("/api/claim", { positionId, wallet });
      refetch();
    } catch {
      /* surfaced elsewhere */
    }
  }

  return (
    <div className="space-y-5">
      <h1 className="display text-3xl leading-none">
        YOUR <span className="text-board-400">LOCKER</span>
      </h1>

      {loading && !p && <div className="flex items-center gap-2 text-muted"><Spinner /> Loading…</div>}

      {p && (
        <>
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="grid grid-cols-2 gap-3 sm:grid-cols-4"
          >
            <Metric label="Cash" value={formatUsdc(p.balance)} unit="mUSDC" />
            <Metric label="In play" value={formatUsdc(p.positionsValue)} unit="mUSDC" />
            <Metric label="Net worth" value={formatUsdc(p.netWorth)} unit="mUSDC" strong />
            <Metric
              label="P&L"
              value={formatPnl(p.totalPnl)}
              unit="mUSDC"
              tone={p.totalPnl >= 0 ? "text-grass-400" : "text-hot-400"}
            />
          </motion.div>

          {redeemable.length > 0 && (
            <motion.div
              initial={{ opacity: 0, scale: 0.97 }}
              animate={{ opacity: 1, scale: 1 }}
              className="card border-grass-500/25 bg-grass-500/5 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="display text-lg text-grass-300">WINNINGS TO COLLECT</span>
                <button className="btn-primary" onClick={() => redeemable.forEach((x) => redeem(x.positionId))}>
                  Collect all ({formatUsdc(redeemable.reduce((a, x) => a + (x.payout ?? 0), 0))} mUSDC)
                </button>
              </div>
            </motion.div>
          )}

          <div>
            <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">
              Open calls ({open.length})
            </h2>
            {open.length === 0 ? (
              <div className="card p-8 text-center text-sm text-muted">
                Nothing riding yet. <Link href="/" className="text-grass-400 hover:underline">Find a match →</Link>
              </div>
            ) : (
              <div className="card divide-y divide-white/5 p-0">
                {open.map((x) => (
                  <div key={x.positionId} className="flex items-center gap-3 p-3">
                    <div className="min-w-0 flex-1">
                      <Link href={`/matches/${x.fixtureId}`} className="block truncate text-sm font-semibold hover:underline">
                        {x.outcomeLabel}
                      </Link>
                      <div className="truncate text-xs text-muted">{x.marketTitle} · {x.matchName}</div>
                    </div>
                    <div className="text-right text-xs text-muted">
                      <div>
                        {x.shares.toFixed(1)}× @ <TickerPrice price={x.currentPrice} />
                      </div>
                      <div>staked {formatUsdc(x.costBasis)}</div>
                    </div>
                    <div className="w-24 text-right">
                      <div className="text-sm font-bold tabular-nums">{formatUsdc(x.currentValue)}</div>
                      <div className={clsx("text-xs tabular-nums", x.pnl >= 0 ? "text-grass-400" : "text-hot-400")}>
                        {formatPnl(x.pnl)}
                      </div>
                    </div>
                    {x.claimStatus === "won" && (
                      <button className="btn-primary px-3 py-1 text-xs" onClick={() => redeem(x.positionId)}>
                        Collect
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function Metric({ label, value, unit, tone, strong }: { label: string; value: string; unit: string; tone?: string; strong?: boolean }) {
  return (
    <div className="card p-3">
      <div className="label">{label}</div>
      <div className={clsx("display", strong ? "text-2xl" : "text-xl", tone)}>{value}</div>
      <div className="text-[10px] uppercase tracking-wide text-muted/60">{unit}</div>
    </div>
  );
}
