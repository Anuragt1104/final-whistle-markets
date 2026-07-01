"use client";

import Link from "next/link";
import clsx from "clsx";
import { useApiData, postJson } from "@/components/useApiData";
import { useWallet } from "@/components/WalletProvider";
import { Spinner } from "@/components/ui";
import { formatCents, formatUsdc, formatPnl } from "@/lib/format";
import type { PortfolioDTO } from "@/lib/dto";

export default function PortfolioPage() {
  const { wallet, connected, connect } = useWallet();
  const { data, loading, refetch } = useApiData<{ portfolio: PortfolioDTO }>(
    wallet ? `/api/portfolio?wallet=${wallet}` : null,
  );

  if (!connected) {
    return (
      <div className="card p-8 text-center">
        <h1 className="text-lg font-semibold">Your portfolio</h1>
        <p className="mt-1 text-sm text-chalk/50">Connect a wallet to see your balance, positions and P&amp;L.</p>
        <button className="btn-primary mt-4" onClick={connect}>Connect wallet</button>
      </div>
    );
  }

  const p = data?.portfolio;
  const open = p?.positions.filter((x) => x.claimStatus === "open" || x.claimStatus === "won") ?? [];
  const redeemable = p?.positions.filter((x) => x.claimStatus === "won") ?? [];

  async function redeem(positionId: string) {
    if (!wallet) return;
    try { await postJson("/api/claim", { positionId, wallet }); refetch(); } catch { /* surfaced elsewhere */ }
  }

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-bold">Portfolio</h1>

      {loading && !p && <div className="flex items-center gap-2 text-chalk/50"><Spinner /> Loading…</div>}

      {p && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Metric label="Cash" value={`${formatUsdc(p.balance)}`} unit="mUSDC" />
            <Metric label="Positions value" value={formatUsdc(p.positionsValue)} unit="mUSDC" />
            <Metric label="Net worth" value={formatUsdc(p.netWorth)} unit="mUSDC" strong />
            <Metric label="Unrealized P&L" value={formatPnl(p.totalPnl)} unit="mUSDC" tone={p.totalPnl >= 0 ? "text-grass-400" : "text-red-400"} />
          </div>

          {redeemable.length > 0 && (
            <div className="card border-grass-500/20 bg-grass-500/5 p-4">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-grass-300">You have winnings to redeem</span>
                <button
                  className="btn-primary"
                  onClick={() => redeemable.forEach((x) => redeem(x.positionId))}
                >
                  Redeem all
                </button>
              </div>
            </div>
          )}

          <div>
            <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-chalk/60">
              Positions ({open.length})
            </h2>
            {open.length === 0 ? (
              <div className="card p-8 text-center text-sm text-chalk/50">
                No open positions. <Link href="/" className="text-grass-400 hover:underline">Browse markets →</Link>
              </div>
            ) : (
              <div className="card divide-y divide-white/5 p-0">
                {open.map((x) => (
                  <div key={x.positionId} className="flex items-center gap-3 p-3">
                    <div className="min-w-0 flex-1">
                      <Link href={`/matches/${x.fixtureId}`} className="block truncate text-sm font-medium hover:underline">
                        {x.outcomeLabel}
                      </Link>
                      <div className="truncate text-xs text-chalk/45">{x.marketTitle} · {x.matchName}</div>
                    </div>
                    <div className="text-right text-xs text-chalk/50">
                      <div>{x.shares.toFixed(1)} sh @ {formatCents(x.currentPrice)}</div>
                      <div>cost {formatUsdc(x.costBasis)}</div>
                    </div>
                    <div className="w-24 text-right">
                      <div className="text-sm font-semibold tabular-nums">{formatUsdc(x.currentValue)}</div>
                      <div className={clsx("text-xs tabular-nums", x.pnl >= 0 ? "text-grass-400" : "text-red-400")}>
                        {formatPnl(x.pnl)}
                      </div>
                    </div>
                    {x.claimStatus === "won" && (
                      <button className="btn-primary px-3 py-1 text-xs" onClick={() => redeem(x.positionId)}>Redeem</button>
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
      <div className={clsx("font-semibold", strong ? "text-xl" : "text-lg", tone)}>{value}</div>
      <div className="text-[10px] uppercase tracking-wide text-chalk/30">{unit}</div>
    </div>
  );
}
