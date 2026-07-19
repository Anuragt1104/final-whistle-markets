import type { ReactNode } from "react";
import Link from "next/link";
import { Nav } from "./Nav";

const MOBILE_LINKS = [
  { href: "/exchange", label: "Markets", glyph: "M" },
  { href: "/demo", label: "Replays", glyph: "R" },
  { href: "/portfolio", label: "Positions", glyph: "P" },
  { href: "/receipts", label: "Proofs", glyph: "V" },
];

export function BroadcastShell({ children }: { children: ReactNode }) {
  return (
    <div className="broadcast-shell">
      <Nav />
      <main className="broadcast-main">{children}</main>
      <footer className="broadcast-footer">
        <span>DEVNET / MOCK COLLATERAL</span>
        <span>LMSR APPLICATION LEDGER</span>
        <span>TXLINE PROOF SETTLEMENT</span>
      </footer>
      <nav className="mobile-command" aria-label="Mobile navigation">
        {MOBILE_LINKS.map((item) => (
          <Link key={item.href} href={item.href}>
            <span aria-hidden="true">{item.glyph}</span>
            {item.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
