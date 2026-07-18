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
  { href: "/", label: "Exchange" },
  { href: "/demo", label: "Replay Vault" },
  { href: "/portfolio", label: "Positions" },
  { href: "/receipts", label: "Trust Console" },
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
    <header className="command-nav">
      <div className="command-nav-inner">
        <Link href="/" className="command-brand">
          <span>FW</span>
          <div><strong>FINAL WHISTLE</strong><small>LIVE MARKET COMMAND</small></div>
        </Link>

        <nav className="desktop-command-links">
          {LINKS.map((l) => {
            const active = l.href === "/" ? pathname === "/" : pathname.startsWith(l.href);
            return (
              <Link
                key={l.href}
                href={l.href}
                className={clsx(
                  "command-link",
                  active && "command-link-active",
                )}
              >
                {l.label}
              </Link>
            );
          })}
        </nav>

        <div className="command-status">
          {source && (
            <span className="source-status" title={source.detail}>
              <span className={clsx(connected && "status-live")} />
              <small>TXLINE</small><strong>{source.mode === "live" ? "LIVE" : "REPLAY"}</strong>
            </span>
          )}
          {wallet && pf?.portfolio && (
            <Link href="/portfolio" className="nav-balance">
              {formatUsdc(pf.portfolio.balance)} mUSDC
            </Link>
          )}
          <WalletButton />
        </div>
      </div>
    </header>
  );
}
