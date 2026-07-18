"use client";

import { useState } from "react";
import Link from "next/link";
import { useApiData, postJson } from "@/components/useApiData";
import { useWallet } from "@/components/WalletProvider";
import { Spinner, Mono } from "@/components/ui";
import { shortAddr } from "@/lib/format";

interface SquadRow {
  squadId: string;
  name: string;
  captain: string;
  members: string[];
  vaultWhole: number;
  basket: string[];
}

export default function SquadsPage() {
  const { wallet, connect, connected } = useWallet();
  const { data, refetch } = useApiData<{ squads: SquadRow[] }>("/api/social");
  const { data: macro } = useApiData<{ markets: { marketId: string; title: string }[] }>("/api/macro");
  const [name, setName] = useState("");
  const [basket, setBasket] = useState<string[]>([]);
  const [deposit, setDeposit] = useState(50);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const squads = data?.squads ?? [];
  const macroMarkets = macro?.markets ?? [];

  function toggleBasket(id: string) {
    setBasket((b) => (b.includes(id) ? b.filter((x) => x !== id) : [...b, id].slice(0, 5)));
  }

  async function create() {
    if (!wallet) return connect();
    setBusy(true);
    setMsg(null);
    try {
      await postJson("/api/social", { action: "create", wallet, name, basket });
      setMsg("Squad created");
      setName("");
      refetch();
    } catch (e: any) {
      setMsg(e?.message ?? "Failed");
    } finally {
      setBusy(false);
    }
  }

  async function join(squadId: string) {
    if (!wallet) return connect();
    setBusy(true);
    try {
      await postJson("/api/social", { action: "join", squadId, wallet, deposit });
      refetch();
    } catch (e: any) {
      setMsg(e?.message ?? "Join failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-whistle/30 bg-whistle/10 px-3 py-2 text-sm text-whistle">
        Experimental — not on the judged path. Use{" "}
        <Link href="/demo" className="underline">
          Judge Demo
        </Link>
        .
      </div>
      <section className="card overflow-hidden">
        <div className="bg-gradient-to-br from-night-700/50 to-transparent p-5">
          <h1 className="display text-3xl leading-none">
            FAN <span className="text-board-400">SQUADS</span>
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-muted">
            Pool mock-USDC with up to 20 fans into a vault basketed across season markets. Shared
            bragging rights — peer pressure that brings everyone back for kickoff.
          </p>
        </div>
      </section>

      <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
        <section className="space-y-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">
            Open squads ({squads.length})
          </h2>
          {squads.length === 0 ? (
            <div className="card p-8 text-center text-sm text-muted">No squads yet — create the first.</div>
          ) : (
            squads.map((s) => (
              <div key={s.squadId} className="card p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold">{s.name}</div>
                    <div className="text-xs text-muted">
                      Captain <Mono>{shortAddr(s.captain)}</Mono> · {s.members.length}/20 · vault $
                      {s.vaultWhole.toFixed(0)}
                    </div>
                  </div>
                  {connected ? (
                    <button className="btn-primary px-3 py-1 text-xs" disabled={busy} onClick={() => join(s.squadId)}>
                      Join + ${deposit}
                    </button>
                  ) : (
                    <button className="btn-primary px-3 py-1 text-xs" onClick={connect}>
                      Connect
                    </button>
                  )}
                </div>
                <div className="mt-2 text-[11px] text-muted">
                  Basket: {s.basket.map((id) => macroMarkets.find((m) => m.marketId === id)?.title ?? id).join(" · ") || "—"}
                </div>
              </div>
            ))
          )}
        </section>

        <aside className="card space-y-3 p-4">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-muted">Create a squad</h3>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Squad name"
            className="w-full rounded-lg border border-white/10 bg-pitch-800 px-3 py-2 text-sm outline-none"
          />
          <div className="label">Basket (season markets)</div>
          <div className="max-h-48 space-y-1 overflow-y-auto">
            {macroMarkets.map((m) => (
              <label key={m.marketId} className="flex cursor-pointer items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={basket.includes(m.marketId)}
                  onChange={() => toggleBasket(m.marketId)}
                />
                {m.title}
              </label>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted">Join deposit $</span>
            <input
              type="number"
              value={deposit}
              onChange={(e) => setDeposit(Number(e.target.value))}
              className="w-20 rounded-lg border border-white/10 bg-pitch-800 px-2 py-1 text-sm"
            />
          </div>
          {connected ? (
            <button className="btn-primary w-full" disabled={busy || !name || basket.length === 0} onClick={create}>
              {busy ? <Spinner /> : "Create squad"}
            </button>
          ) : (
            <button className="btn-primary w-full" onClick={connect}>
              Connect wallet
            </button>
          )}
          {msg && <p className="text-xs text-grass-300">{msg}</p>}
          <p className="text-[11px] text-muted">
            Also grab a{" "}
            <Link href="/" className="text-sky-300 hover:underline">
              Match Pass
            </Link>{" "}
            on any fixture page for free Moment chips.
          </p>
        </aside>
      </div>
    </div>
  );
}
