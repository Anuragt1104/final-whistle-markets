"use client";

import Link from "next/link";
import clsx from "clsx";
import { useApiData, postJson } from "@/components/useApiData";
import { useWallet } from "@/components/WalletProvider";
import { Spinner } from "@/components/ui";

interface BoardRow {
  wallet: string;
  walletShort: string;
  xp: number;
  rank: string;
  momentStreak: number;
  bestMomentStreak: number;
  momentHitRate: number;
  momentWins: number;
  mesoTrades: number;
  parlayWins: number;
  badges: string[];
  streakMultiplier: number;
}

interface Profile {
  wallet: string;
  xp: number;
  rankLabel: string;
  nextRankAt: number | null;
  momentStreak: number;
  streakMultiplier: number;
  momentHitRate: number;
  momentWins: number;
  momentLosses: number;
  badges: string[];
  shieldAvailable: boolean;
  quest: { meso: boolean; micro: boolean; claimed: boolean };
}

export default function WhistleboardPage() {
  const { wallet, connected, connect } = useWallet();
  const { data, loading, refetch } = useApiData<{
    board: BoardRow[];
    profile: Profile | null;
  }>(`/api/engagement${wallet ? `?wallet=${wallet}` : ""}`);

  async function ping() {
    if (!wallet) return connect();
    await postJson("/api/engagement", { wallet, action: "ping" });
    refetch();
  }

  async function shield() {
    if (!wallet) return;
    try {
      await postJson("/api/engagement", { wallet, action: "shield" });
      refetch();
    } catch (e: any) {
      alert(e?.message ?? "Shield failed");
    }
  }

  const board = data?.board ?? [];
  const me = data?.profile;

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
            WHISTLE <span className="text-board-400">BOARD</span>
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-muted">
            Rank by Whistle Points — earned for Moments called, match trades, parlays, and daily
            kickoff quests. Streaks multiply your next Moment stake. Status &amp; access, never
            pay-to-win odds.
          </p>
        </div>
      </section>

      {connected && me ? (
        <section className="card grid gap-4 p-5 sm:grid-cols-[1fr_auto]">
          <div>
            <div className="label">Your rank</div>
            <div className="display text-2xl text-board-400">{me.rankLabel}</div>
            <div className="mt-1 text-sm text-muted">
              {me.xp} XP
              {me.nextRankAt != null && <span> · next rank at {me.nextRankAt}</span>}
            </div>
            <div className="mt-3 flex flex-wrap gap-2 text-xs">
              <span className="chip border border-board-500/30 bg-board-500/10 text-board-400">
                Moment streak {me.momentStreak} · {me.streakMultiplier}× next call
              </span>
              <span className="chip border border-white/10 bg-white/5">
                Hit rate {(me.momentHitRate * 100).toFixed(0)}% ({me.momentWins}W/{me.momentLosses}L)
              </span>
              <span
                className={clsx(
                  "chip border",
                  me.quest.claimed
                    ? "border-grass-500/30 bg-grass-500/10 text-grass-300"
                    : "border-white/10 bg-white/5",
                )}
              >
                Kickoff quest: {me.quest.meso ? "✓" : "○"} meso · {me.quest.micro ? "✓" : "○"} moment
                {me.quest.claimed ? " · claimed" : ""}
              </span>
            </div>
            {me.badges.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1">
                {me.badges.map((b) => (
                  <span key={b} className="chip border border-sky-500/20 bg-sky-500/10 text-[10px] text-sky-300">
                    {b}
                  </span>
                ))}
              </div>
            )}
          </div>
          <div className="flex flex-col gap-2">
            <button className="btn-ghost" onClick={ping}>
              Claim daily XP
            </button>
            <button
              className="btn-ghost"
              onClick={shield}
              disabled={!me.shieldAvailable || me.momentStreak === 0}
              title="One free miss per week — keeps your streak"
            >
              Streak shield
            </button>
          </div>
        </section>
      ) : (
        <div className="card p-4 text-sm text-muted">
          <button className="btn-primary" onClick={connect}>
            Connect wallet
          </button>{" "}
          to track XP, streaks, and quests.
        </div>
      )}

      <section className="card divide-y divide-white/5">
        <div className="flex items-center justify-between px-4 py-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">
            Leaderboard ({board.length})
          </h2>
          {loading && <Spinner />}
        </div>
        {board.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted">
            No callers yet —{" "}
            <Link href="/" className="text-grass-400 hover:underline">
              place a trade
            </Link>{" "}
            to open the board.
          </div>
        ) : (
          board.map((row, i) => (
            <div
              key={row.wallet}
              className={clsx(
                "grid grid-cols-[2rem_1fr_auto] items-center gap-3 px-4 py-2.5",
                wallet === row.wallet && "bg-grass-500/5",
              )}
            >
              <span className="display text-lg text-muted">{i + 1}</span>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-semibold">{row.walletShort}</span>
                  <span className="chip border border-white/10 bg-white/5 text-[10px]">{row.rank}</span>
                  {row.streakMultiplier > 1 && (
                    <span className="text-[10px] text-board-400">{row.streakMultiplier}× streak</span>
                  )}
                </div>
                <div className="text-[11px] text-muted">
                  {row.momentWins} moments · {(row.momentHitRate * 100).toFixed(0)}% hit · {row.parlayWins}{" "}
                  parlays · best streak {row.bestMomentStreak}
                </div>
              </div>
              <div className="text-right">
                <div className="font-bold tabular-nums">{row.xp}</div>
                <div className="label">XP</div>
              </div>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
