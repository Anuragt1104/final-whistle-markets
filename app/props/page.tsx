"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { useApiData, postJson } from "@/components/useApiData";
import { useWallet } from "@/components/WalletProvider";
import { StatusBadge, Spinner, Mono, TickerPrice } from "@/components/ui";
import { formatVolume, shortAddr, countdown } from "@/lib/format";
import { statToken } from "@/lib/stats";
import type { FixtureDTO, MarketDTO, SourceStatusDTO } from "@/lib/dto";

const STAT_OPTIONS: { base: number; label: (h: string, a: string) => string }[] = [
  { base: 1, label: (h) => `${h} goals` },
  { base: 2, label: (_h, a) => `${a} goals` },
  { base: 7, label: (h) => `${h} corners` },
  { base: 8, label: (_h, a) => `${a} corners` },
  { base: 3, label: (h) => `${h} yellow cards` },
  { base: 4, label: (_h, a) => `${a} yellow cards` },
  { base: 5, label: (h) => `${h} red cards` },
  { base: 6, label: (_h, a) => `${a} red cards` },
];

const COMPARISONS = [">", ">=", "==", "<=", "<"] as const;

export default function PropsPage() {
  const { wallet, connected, connect } = useWallet();
  const { data: fx } = useApiData<{ fixtures: FixtureDTO[]; source: SourceStatusDTO }>("/api/fixtures");
  const { data: propsData, refetch } = useApiData<{ props: MarketDTO[] }>("/api/props");

  const eligible = useMemo(
    () =>
      (fx?.fixtures ?? [])
        .filter((f) => f.category !== "finished")
        .sort((a, b) => a.kickoffTime - b.kickoffTime),
    [fx],
  );

  const [fixtureId, setFixtureId] = useState<string>("");
  const [statA, setStatA] = useState<number>(7);
  const [useB, setUseB] = useState<boolean>(true);
  const [statB, setStatB] = useState<number>(8);
  const [combinator, setCombinator] = useState<"add" | "subtract">("add");
  const [comparison, setComparison] = useState<(typeof COMPARISONS)[number]>(">");
  const [threshold, setThreshold] = useState<number>(10);
  const [title, setTitle] = useState<string>("");
  const [side, setSide] = useState<"yes" | "no">("yes");
  const [stake, setStake] = useState<number>(50);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const fixture = eligible.find((f) => f.fixtureId === fixtureId) ?? eligible[0];
  const activeFixtureId = fixture?.fixtureId ?? "";
  const home = fixture?.homeTeam ?? "Home";
  const away = fixture?.awayTeam ?? "Away";

  const canonical = useMemo(() => {
    const lhs = useB
      ? `${statToken(statA)} ${combinator === "add" ? "+" : "-"} ${statToken(statB)}`
      : statToken(statA);
    return `${lhs} ${comparison} ${threshold}`;
  }, [statA, statB, useB, combinator, comparison, threshold]);

  const statLabel = (base: number) =>
    STAT_OPTIONS.find((s) => s.base === base)?.label(home, away) ?? `stat ${base}`;
  const humanRule = useB
    ? `${statLabel(statA)} ${combinator === "add" ? "+" : "−"} ${statLabel(statB)} ${comparison} ${threshold}`
    : `${statLabel(statA)} ${comparison} ${threshold}`;

  async function create() {
    if (!wallet || !activeFixtureId) return;
    setBusy(true); setErr(null); setMsg(null);
    try {
      const r = await postJson<{ market: MarketDTO }>("/api/props", {
        fixtureId: activeFixtureId,
        wallet,
        statA,
        statB: useB ? statB : undefined,
        combinator: useB ? combinator : "single",
        comparison,
        threshold,
        title: title || undefined,
        side,
        stake: stake > 0 ? stake : undefined,
      });
      setMsg(`Prop created${stake > 0 ? ` — ${stake} mUSDC locked on ${side.toUpperCase()}` : ""}. It settles automatically from the TxLINE proof.`);
      setTitle("");
      refetch();
    } catch (e: any) {
      setErr(e?.message ?? "Failed to create prop");
    } finally {
      setBusy(false);
    }
  }

  const allProps = propsData?.props ?? [];

  return (
    <div className="space-y-6">
      {/* hero */}
      <section className="card overflow-hidden">
        <div className="bg-gradient-to-br from-night-700/50 to-transparent p-5">
          <h1 className="display text-3xl leading-none">
            PROP <span className="text-board-400">STUDIO</span>
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-muted">
            Write your own parametric market on any stat TxLINE can prove — goals, corners, cards,
            sums and differences. Lock collateral on your side like an insurance premium; the
            second a verified TxLINE Merkle proof lands, the payout releases automatically. No
            bookmaker, no manual grading.
          </p>
          <div className="mt-3 flex flex-wrap gap-2 text-xs">
            <span className="chip border border-sky-500/25 bg-sky-500/10 text-sky-300">
              e.g. “{home} corners + {away} corners &gt; 10”
            </span>
            <span className="chip border border-white/10 bg-white/5 text-muted">
              Settled by the same proof-gated keeper as every market
            </span>
          </div>
        </div>
      </section>

      <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
        {/* builder */}
        <section className="card p-5">
          <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-muted">Build a prop</h2>

          <div className="space-y-4">
            <FieldRow label="Match">
              <select
                value={activeFixtureId}
                onChange={(e) => setFixtureId(e.target.value)}
                className="w-full rounded-lg border border-white/10 bg-pitch-800 px-3 py-2 text-sm outline-none"
              >
                {eligible.map((f) => (
                  <option key={f.fixtureId} value={f.fixtureId}>
                    {f.homeTeam} vs {f.awayTeam}
                    {f.category === "live" ? ` — LIVE ${f.minute}'` : ` — in ${countdown(f.kickoffTime)}`}
                  </option>
                ))}
              </select>
            </FieldRow>

            <FieldRow label="Stat A">
              <select
                value={statA}
                onChange={(e) => setStatA(Number(e.target.value))}
                className="w-full rounded-lg border border-white/10 bg-pitch-800 px-3 py-2 text-sm outline-none"
              >
                {STAT_OPTIONS.map((s) => (
                  <option key={s.base} value={s.base}>{s.label(home, away)}</option>
                ))}
              </select>
            </FieldRow>

            <FieldRow label="Combine">
              <div className="flex flex-wrap items-center gap-2">
                <Toggle active={!useB} onClick={() => setUseB(false)}>single stat</Toggle>
                <Toggle active={useB && combinator === "add"} onClick={() => { setUseB(true); setCombinator("add"); }}>A + B</Toggle>
                <Toggle active={useB && combinator === "subtract"} onClick={() => { setUseB(true); setCombinator("subtract"); }}>A − B</Toggle>
              </div>
            </FieldRow>

            {useB && (
              <FieldRow label="Stat B">
                <select
                  value={statB}
                  onChange={(e) => setStatB(Number(e.target.value))}
                  className="w-full rounded-lg border border-white/10 bg-pitch-800 px-3 py-2 text-sm outline-none"
                >
                  {STAT_OPTIONS.map((s) => (
                    <option key={s.base} value={s.base}>{s.label(home, away)}</option>
                  ))}
                </select>
              </FieldRow>
            )}

            <FieldRow label="Condition">
              <div className="flex items-center gap-2">
                <select
                  value={comparison}
                  onChange={(e) => setComparison(e.target.value as any)}
                  className="rounded-lg border border-white/10 bg-pitch-800 px-3 py-2 text-sm outline-none"
                >
                  {COMPARISONS.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                <input
                  type="number"
                  value={threshold}
                  onChange={(e) => setThreshold(Number(e.target.value))}
                  className="w-24 rounded-lg border border-white/10 bg-pitch-800 px-3 py-2 text-sm outline-none"
                />
                <span className="text-xs text-muted">at full time</span>
              </div>
            </FieldRow>

            <FieldRow label="Title (optional)">
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={`Prop: ${humanRule}`}
                className="w-full rounded-lg border border-white/10 bg-pitch-800 px-3 py-2 text-sm outline-none placeholder:text-chalk/25"
              />
            </FieldRow>

            {/* predicate preview */}
            <div className="rounded-xl border border-white/10 bg-pitch-900/60 p-3">
              <div className="label">Canonical predicate — what the proof settles</div>
              <Mono className="text-sm text-grass-300">{canonical}</Mono>
              <p className="mt-1 text-xs text-muted">Pays YES if {humanRule} in {home} vs {away}.</p>
            </div>

            {/* stake */}
            <FieldRow label="Lock collateral">
              <div className="flex flex-wrap items-center gap-2">
                <Toggle active={side === "yes"} onClick={() => setSide("yes")} tone="grass">YES — it happens</Toggle>
                <Toggle active={side === "no"} onClick={() => setSide("no")} tone="red">NO — hedge / insure</Toggle>
                <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-pitch-800 px-2">
                  <span className="text-chalk/40">$</span>
                  <input
                    type="number" min={0} value={stake}
                    onChange={(e) => setStake(Math.max(0, Number(e.target.value)))}
                    className="w-20 bg-transparent py-2 text-sm outline-none"
                  />
                </div>
                <span className="text-xs text-muted">mUSDC premium (0 = just open the market)</span>
              </div>
            </FieldRow>

            {connected ? (
              <button className="btn-primary w-full" onClick={create} disabled={busy || !activeFixtureId}>
                {busy ? <Spinner /> : stake > 0 ? `Create & lock ${stake} mUSDC on ${side.toUpperCase()}` : "Create prop market"}
              </button>
            ) : (
              <button className="btn-primary w-full" onClick={connect}>Connect wallet to create</button>
            )}
            {msg && <p className="text-xs text-grass-300">{msg}</p>}
            {err && <p className="text-xs text-red-300">{err}</p>}
          </div>
        </section>

        {/* insurance explainer */}
        <aside className="space-y-4">
          <div className="card p-4">
            <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">
              Parametric insurance, not a bookie
            </h3>
            <ol className="space-y-2 text-sm text-chalk/70">
              <li><span className="text-board-400">1.</span> Define the trigger — any provable stat condition (the predicate above).</li>
              <li><span className="text-board-400">2.</span> Lock collateral into the market's escrow. Buying <span className="text-grass-300">YES</span> backs the event; buying <span className="text-red-300">NO</span> insures against it.</li>
              <li><span className="text-board-400">3.</span> At full time any keeper submits the TxLINE Merkle proof — the outcome resolves from the predicate, and winning shares redeem 1 mUSDC each. Automatically.</li>
            </ol>
            <p className="mt-3 text-xs text-muted">
              Example: a fan-zone bar hedging a free-drinks promo on “{home} corners + {away} corners &gt; 10”
              buys NO — if the corners come, the payout covers the promo.
            </p>
          </div>
          <div className="card p-4 text-xs text-muted">
            Anyone can trade your prop once it's live — it's a real LMSR market with its own escrow
            address, and it shows up on the match page next to the standard slate.
          </div>
        </aside>
      </div>

      {/* existing props */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">
          Open props &amp; policies ({allProps.length})
        </h2>
        {allProps.length === 0 ? (
          <div className="card p-8 text-center text-sm text-muted">
            No custom props yet — write the first one above.
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {allProps.map((p) => (
              <Link key={p.marketId} href={`/matches/${p.fixtureId}`} className="card block p-4 transition hover:border-white/15">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-semibold">{p.title}</div>
                    <div className="text-xs text-muted">{p.fixture.homeTeam} vs {p.fixture.awayTeam}</div>
                  </div>
                  <StatusBadge status={p.status} />
                </div>
                {p.predicate && (
                  <Mono className="mt-2 block text-[11px] text-chalk/60">{p.predicate.canonicalString}</Mono>
                )}
                <div className="mt-3 flex items-center justify-between text-sm">
                  <span className="flex items-center gap-3">
                    <span>YES <span className="font-bold"><TickerPrice price={p.prices.yes ?? 0} /></span></span>
                    <span className="text-chalk/60">NO <span className="font-bold"><TickerPrice price={p.prices.no ?? 0} /></span></span>
                  </span>
                  <span className="text-xs text-muted">
                    {formatVolume(p.volume)} · by <Mono>{shortAddr(p.creator ?? "")}</Mono>
                  </span>
                </div>
                {p.status === "settled" && p.winningOutcome && (
                  <div className="mt-2 text-xs text-grass-300">
                    Resolved {p.winningOutcome.toUpperCase()}
                    {p.settlementReceiptId && <span className="text-muted"> · proof receipt on match page</span>}
                  </div>
                )}
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function FieldRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="label mb-1">{label}</div>
      {children}
    </div>
  );
}

function Toggle({
  active,
  onClick,
  children,
  tone,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  tone?: "grass" | "red";
}) {
  return (
    <button
      onClick={onClick}
      className={clsx(
        "rounded-lg border px-3 py-1.5 text-sm transition",
        active
          ? tone === "red"
            ? "border-red-400/50 bg-red-500/10 text-red-200"
            : "border-grass-400/60 bg-grass-500/10 text-grass-200"
          : "border-white/10 text-muted hover:border-white/25 hover:text-chalk",
      )}
    >
      {children}
    </button>
  );
}
