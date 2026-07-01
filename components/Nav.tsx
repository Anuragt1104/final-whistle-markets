"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import clsx from "clsx";
import { WalletButton } from "./WalletButton";
import { useLive } from "./LiveProvider";
import { useApiData } from "./useApiData";
import type { SourceStatusDTO } from "@/lib/dto";

const LINKS = [
  { href: "/", label: "Markets" },
  { href: "/keeper", label: "Keeper" },
  { href: "/receipts", label: "Proofs" },
];

export function Nav() {
  const pathname = usePathname();
  const { connected } = useLive();
  const { data } = useApiData<{ source: SourceStatusDTO }>("/api/status");
  const source = data?.source;

  return (
    <header className="sticky top-0 z-30 border-b border-white/5 bg-pitch-900/80 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 py-3">
        <Link href="/" className="flex items-center gap-2">
          <span className="text-xl">🏁</span>
          <span className="font-semibold tracking-tight">Final Whistle Markets</span>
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
                  active ? "bg-white/10 text-chalk" : "text-chalk/60 hover:text-chalk",
                )}
              >
                {l.label}
              </Link>
            );
          })}
        </nav>

        <div className="ml-auto flex items-center gap-3">
          {source && (
            <span
              className="chip border border-white/10 bg-white/5 text-chalk/70"
              title={source.detail}
            >
              <span
                className={clsx(
                  "h-1.5 w-1.5 rounded-full",
                  connected ? "bg-grass-400 live-dot" : "bg-chalk/30",
                )}
              />
              TxLINE · {source.mode === "live" ? "Live" : "Replay"}
            </span>
          )}
          <WalletButton />
        </div>
      </div>
    </header>
  );
}
