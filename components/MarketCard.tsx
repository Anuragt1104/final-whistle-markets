"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { useWallet } from "./WalletProvider";
import { postJson } from "./useApiData";
import { StatusBadge, Spinner, Sparkline, ChangeChip, TickerPrice } from "./ui";
import { formatCents, formatUsdc, formatVolume, formatPnl } from "@/lib/format";
import type { MarketDTO, PositionDTO, ReceiptDTO } from "@/lib/dto";

const QUICK = [10, 25, 100];

export function MarketCard({
  market,
  myPositions,
}: {
  market: MarketDTO;
  myPositions: PositionDTO[];
}) {
  const { wallet, connected, connect } = useWallet();
  const [selected, setSelected] = useState<string | null>(null);
  const [amount, setAmount] = useState<number>(25);
  const [quote, setQuote] = useState<{ shares: number; cost: number; avgPrice: number; revision: number; priceImpact: number; expiresAt: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [settledReceipt, setSettledReceipt] = useState<ReceiptDTO | null>(null);

  const settled = market.status === "settled" || settledReceipt !== null;
  const canSettle = !settledReceipt && (market.status === "settlement_ready" || market.status === "proof_pending");

  useEffect(() => {
    if (!msg && !err) return;
    const t = setTimeout(() => { setMsg(null); setErr(null); }, 4000);
    return () => clearTimeout(t);
  }, [msg, err]);

  // Live quote preview when an outcome + amount are chosen.
  useEffect(() => {
    if (!selected || !market.tradable || amount <= 0) {
      setQuote(null);
      return;
    }
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const res = await fetch("/api/trades/quote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ marketId: market.marketId, wallet, outcome: selected, side: "buy", amount }),
        });
        const j = await res.json();
        if (!cancelled && res.ok) setQuote(j);
      } catch {
        /* ignore */
      }
    }, 180);
    return () => { cancelled = true; clearTimeout(t); };
  }, [selected, amount, market.marketId, market.tradable, market.revision, wallet]);

  function labelFor(id: string) {
    if (id === "void") return "Voided — stakes refunded";
    return market.outcomes.find((o) => o.id === id)?.label ?? id;
  }

  async function buy() {
    if (!wallet || !selected || !quote) return;
    setBusy(true); setErr(null); setMsg(null);
    try {
      const r = await postJson<{ shares: number }>("/api/trades", {
        marketId: market.marketId, wallet, outcome: selected, side: "buy", amount,
        expectedRevision: quote.revision, clientOrderId: crypto.randomUUID(),
      });
      setMsg(`Bought ${r.shares.toFixed(1)} ${labelFor(selected)} shares`);
      setSelected(null);
    } catch (e: any) {
      setErr(e?.message ?? "Trade failed");
    } finally { setBusy(false); }
  }

  async function sell(outcome: string, shares: number) {
    if (!wallet) return;
    setBusy(true); setErr(null);
    try {
      const sellQuote = await postJson<{ revision: number }>("/api/trades/quote", {
        marketId: market.marketId, wallet, outcome, side: "sell", shares,
      });
      const r = await postJson<{ cost: number }>("/api/trades", {
        marketId: market.marketId, wallet, outcome, side: "sell", shares,
        expectedRevision: sellQuote.revision, clientOrderId: crypto.randomUUID(),
      });
      setMsg(`Sold — received ${formatUsdc(Math.abs(r.cost))} mUSDC`);
    } catch (e: any) {
      setErr(e?.message ?? "Sell failed");
    } finally { setBusy(false); }
  }

  async function settle() {
    setBusy(true); setErr(null);
    try {
      const result = await postJson<{ receipt?: ReceiptDTO }>(`/api/markets/${market.marketId}/settle`, wallet ? { wallet } : {});
      if (result.receipt) setSettledReceipt(result.receipt);
    }
    catch (e: any) { setErr(e?.message ?? "Settlement failed"); }
    finally { setBusy(false); }
  }

  async function redeem(positionId: string) {
    if (!wallet) return;
    setBusy(true); setErr(null);
    try {
      const r = await postJson<{ payout: number }>("/api/claim", { positionId, wallet });
      setMsg(`Redeemed ${formatUsdc(r.payout)} mUSDC`);
    } catch (e: any) { setErr(e?.message ?? "Redeem failed"); }
    finally { setBusy(false); }
  }

  const primary = market.outcomes[0]?.id;
  const series = market.history.map((h) => h.p[primary] ?? 0);
  const heldByOutcome: Record<string, PositionDTO> = {};
  for (const p of myPositions) if (p.shares > 1e-6) heldByOutcome[p.outcome] = p;

  return (
    <div className="card p-4">
      {/* header */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="flex items-center gap-1.5 truncate font-semibold leading-tight">
            <span className="truncate">{market.title}</span>
            {market.kind === "custom" && (
              <span className="chip shrink-0 border border-sky-500/25 bg-sky-500/10 text-[10px] text-sky-300">
                custom prop
              </span>
            )}
          </h3>
          <p className="mt-0.5 line-clamp-1 text-xs text-chalk/45">{market.ruleText}</p>
        </div>
        {settled ? <StatusBadge status="settled" /> : <Sparkline series={series} />}
      </div>

      {/* outcomes */}
      <div className={clsx("mt-3 grid gap-2", market.outcomes.length === 2 ? "grid-cols-2" : "grid-cols-1")}>
        {market.outcomes.map((o) => {
          const price = market.prices[o.id] ?? 0;
          const change = market.change[o.id] ?? 0;
          const isWinner = settled && market.winningOutcome === o.id;
          const isSel = selected === o.id;
          const held = heldByOutcome[o.id];
          return (
            <button
              key={o.id}
              disabled={!market.tradable}
              onClick={() => setSelected(isSel ? null : o.id)}
              className={clsx(
                "group relative overflow-hidden rounded-xl border px-3 py-2.5 text-left transition",
                isWinner ? "border-grass-500/50 bg-grass-500/10"
                  : isSel ? "border-grass-400 bg-grass-500/10"
                  : "border-white/10 hover:border-white/25 hover:bg-white/[0.03]",
                !market.tradable && !isWinner && "opacity-90",
              )}
            >
              <div className="absolute inset-y-0 left-0 bg-white/[0.05]" style={{ width: `${price * 100}%` }} />
              <div className="relative flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 truncate text-sm font-medium">
                  {isWinner && <span className="text-grass-400">✓</span>}
                  {o.label}
                </span>
                <div className="flex shrink-0 items-baseline gap-2">
                  {!settled && <ChangeChip delta={change} />}
                  <span className="text-lg font-bold"><TickerPrice price={price} /></span>
                </div>
              </div>
              {held && (
                <div className="relative mt-1 text-[11px] text-chalk/50">
                  you hold {held.shares.toFixed(1)} · {formatUsdc(held.currentValue)} mUSDC
                </div>
              )}
            </button>
          );
        })}
      </div>

      {/* buy panel */}
      {selected && market.tradable && (
        <div className="mt-3 rounded-xl border border-white/10 bg-pitch-900/60 p-3">
          <div className="flex items-center justify-between">
            <span className="text-sm">
              Buy <span className="font-semibold text-grass-300">{labelFor(selected)}</span> @ {formatCents(market.prices[selected] ?? 0)}
            </span>
            <button className="text-xs text-chalk/40 hover:text-chalk" onClick={() => setSelected(null)}>✕</button>
          </div>
          <div className="mt-2 flex items-center gap-2">
            <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-pitch-800 px-2">
              <span className="text-chalk/40">$</span>
              <input
                type="number" min={1} value={amount}
                onChange={(e) => setAmount(Math.max(1, Number(e.target.value)))}
                className="w-16 bg-transparent py-1.5 text-sm outline-none"
              />
            </div>
            {QUICK.map((q) => (
              <button key={q} onClick={() => setAmount(q)}
                className={clsx("rounded-md px-2 py-1 text-xs", amount === q ? "bg-white/10 text-chalk" : "text-chalk/50 hover:text-chalk")}>
                ${q}
              </button>
            ))}
            {connected ? (
              <button className="btn-primary ml-auto" onClick={buy} disabled={busy}>
                {busy ? <Spinner /> : "Buy"}
              </button>
            ) : (
              <button className="btn-primary ml-auto" onClick={connect}>Connect</button>
            )}
          </div>
          {quote && (
            <div className="mt-2 grid grid-cols-2 gap-1 text-xs text-chalk/50">
              <span>≈ {quote.shares.toFixed(1)} shares @ avg {formatCents(quote.avgPrice)}</span>
              <span className="text-right">impact {(quote.priceImpact * 100).toFixed(2)}¢</span>
              <span>quote revision {quote.revision}</span>
              <span className="text-right">redeems: <span className="text-grass-300">{formatUsdc(Math.round(quote.shares * 1_000_000))}</span></span>
            </div>
          )}
        </div>
      )}

      {/* held shares — sell (while tradable) */}
      {market.tradable && Object.values(heldByOutcome).length > 0 && (
        <div className="mt-2 space-y-1">
          {Object.values(heldByOutcome).map((h) => (
            <div key={h.outcome} className="flex items-center justify-between rounded-lg bg-white/[0.03] px-2 py-1.5 text-xs">
              <span className="text-chalk/60">{h.outcomeLabel}: {h.shares.toFixed(1)} shares</span>
              <span className="flex items-center gap-2">
                <span className={clsx("tabular-nums", h.pnl >= 0 ? "text-grass-400" : "text-red-400")}>
                  {formatPnl(h.pnl)}
                </span>
                <button className="rounded-md border border-white/10 px-2 py-0.5 hover:bg-white/5" onClick={() => sell(h.outcome, h.shares)} disabled={busy}>
                  Sell
                </button>
              </span>
            </div>
          ))}
        </div>
      )}

      {/* settle */}
      {canSettle && (
        <div className="mt-3 rounded-xl border border-sky-500/20 bg-sky-500/5 p-3">
          <p className="text-xs text-chalk/60">Match is final — settle from the TxLINE proof.</p>
          <button className="btn-primary mt-2 w-full" onClick={settle} disabled={busy}>
            {busy ? <Spinner /> : "⚖ Settle from TxLINE proof"}
          </button>
        </div>
      )}

      {/* settled: redeem + receipt */}
      {settled && (
        <div className="mt-3 space-y-2 rounded-xl border border-grass-500/20 bg-grass-500/5 p-3">
          <div className="flex items-center justify-between text-sm">
            <span className="text-chalk/60">Result: <span className="font-semibold text-grass-300">{labelFor(market.winningOutcome ?? settledReceipt?.winningOutcome ?? "void")}</span></span>
            {(market.settlementReceiptId || settledReceipt) && (
              <Link href={`/receipts/${market.marketId}`} className="text-grass-400 hover:underline">Proof receipt →</Link>
            )}
          </div>
          {myPositions.filter((p) => p.claimStatus === "won").map((p) => (
            <div key={p.positionId} className="flex items-center justify-between rounded-lg bg-pitch-900/50 px-2 py-1.5 text-sm">
              <span className="text-chalk/70">{p.shares.toFixed(1)} winning shares → <span className="text-grass-300">{formatUsdc(p.payout ?? 0)} mUSDC</span></span>
              <button className="btn-primary px-3 py-1 text-xs" onClick={() => redeem(p.positionId)} disabled={busy}>Redeem</button>
            </div>
          ))}
          {myPositions.filter((p) => p.claimStatus === "claimed").length > 0 && (
            <p className="text-[11px] text-chalk/40">Redeemed ✓</p>
          )}
        </div>
      )}

      {/* footer: volume + pricing source */}
      <div className="mt-3 flex items-center justify-between border-t border-white/5 pt-2 text-[11px] text-chalk/40">
        <span>
          Traded {formatVolume(market.volume)}
          {market.pricingSource ? ` · ${market.pricingSource}` : ""}
        </span>
        {!settled && !market.tradable && <span>trading closed</span>}
      </div>
      {market.referencePrices && (
        <p className="mt-1 text-[10px] text-chalk/35">
          Consensus ref{" "}
          {Object.entries(market.referencePrices)
            .map(([k, v]) => `${k} ${(Number(v) * 100).toFixed(0)}¢`)
            .join(" · ")}{" "}
          (display only)
        </p>
      )}

      {msg && <p className="mt-2 text-xs text-grass-300">{msg}</p>}
      {err && <p className="mt-2 text-xs text-red-300">{err}</p>}
    </div>
  );
}
