import type { Metadata } from "next";
import { Anton, Archivo } from "next/font/google";
import "./globals.css";
import { WalletProvider } from "@/components/WalletProvider";
import { LiveProvider } from "@/components/LiveProvider";
import { Nav } from "@/components/Nav";

// Broadcast-poster display face for scorelines and moment banners…
const display = Anton({ weight: "400", subsets: ["latin"], variable: "--font-display" });
// …and a sporty grotesque for everything else.
const body = Archivo({ subsets: ["latin"], variable: "--font-body" });

export const metadata: Metadata = {
  title: "Final Whistle — call the next moment",
  description:
    "Live World Cup prediction markets that open on the action — a penalty, a corner, a VAR check — and settle from verifiable TxLINE proofs on Solana.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable}`}>
      <body className="min-h-screen font-sans">
        <LiveProvider>
          <WalletProvider>
            <Nav />
            <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
            <footer className="mx-auto max-w-6xl px-4 py-10 text-center text-xs text-muted/60">
              Demo only · not real-money wagering · mock/devnet collateral · every settlement backed
              by a TxLINE proof
            </footer>
          </WalletProvider>
        </LiveProvider>
      </body>
    </html>
  );
}
