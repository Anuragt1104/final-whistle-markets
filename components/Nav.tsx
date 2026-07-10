"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import clsx from "clsx";
import { WalletButton } from "./WalletButton";
import { useWallet } from "./WalletProvider";
import { useLive } from "./LiveProvider";
import { useApiData } from "./useApiData";
import { formatUsdc } from "@/lib/format";
import type { SourceStatusDTO, PortfolioDTO } from "@/lib/dto";

const LINKS = [
  { href: "/", label: "Markets" },
  { href: "/season", label: "Season" },
  { href: "/whistleboard", label: "Board" },
  { href: "/analytics", label: "Analytics" },
  { href: "/props", label: "Props" },
  { href: "/squads", label: "Squads" },
  { href: "/portfolio", label: "Portfolio" },
  { href: "/keeper", label: "Keeper" },
  { href: "/receipts", label: "Proofs" },
  { href: "/verify", label: "Verify" },
];

export function Nav() {
  const pathname = usePathname();
  const { connected } = useLive();
  const { wallet } = useWallet();
  const { data } = useApiData<{ source: SourceStatusDTO }>("/api/status");
  const { data: pf } = useApiData<{ portfolio: PortfolioDTO }>(
    wallet ? `/api/portfolio?wallet=${wallet}` : null,
  );
  const source = data?.source;

  return (
    <header className="sticky top-0 z-30 border-b border-white/5 bg-night-900/85 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 py-3">
        <Link href="/" className="flex items-center gap-2">
          <span className="display text-xl leading-none text-board-400">FINAL WHISTLE</span>
        </Link>

        <nav className="ml-4 hidden gap-1 sm:flex">
          {LINKS.map((l) => {
            const active = l.href === "/" ? pathname === "/" : pathname.startsWith(l.href);
            return (
              <Link
                key={l.href}
                href={l.href}
                className={clsx(
                  "rounded-lg px-3 py-1.5 text-sm transition",
                  active ? "bg-white/10 text-chalk" : "text-muted hover:text-chalk",
                )}
              >
                {l.label}
              </Link>
            );
          })}
        </nav>

        <div className="ml-auto flex items-center gap-3">
          {source && (
            <span className="chip hidden border border-white/10 bg-white/5 text-muted md:inline-flex" title={source.detail}>
              <span className={clsx("h-1.5 w-1.5 rounded-full", connected ? "bg-grass-400 live-dot" : "bg-chalk/30")} />
              TxLINE · {source.mode === "live" ? "Live" : "Replay"}
            </span>
          )}
          {wallet && pf?.portfolio && (
            <>
              <Link href="/whistleboard" className="chip hidden border border-board-500/25 bg-board-500/10 text-board-400 sm:inline-flex">
                Board
              </Link>
              <Link href="/portfolio" className="chip border border-grass-500/20 bg-grass-500/10 text-grass-300">
                {formatUsdc(pf.portfolio.balance)} mUSDC
              </Link>
            </>
          )}
          <WalletButton />
        </div>
      </div>
    </header>
  );
}
