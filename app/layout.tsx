import type { Metadata } from "next";
import "./globals.css";
import { WalletProvider } from "@/components/WalletProvider";
import { LiveProvider } from "@/components/LiveProvider";
import { Nav } from "@/components/Nav";

export const metadata: Metadata = {
  title: "Final Whistle Markets",
  description:
    "World Cup prediction markets where every payout is backed by a verifiable TxLINE proof receipt, settled on Solana.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen">
        <LiveProvider>
          <WalletProvider>
            <Nav />
            <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
            <footer className="mx-auto max-w-6xl px-4 py-10 text-center text-xs text-chalk/30">
              Demo only · not real-money wagering · mock/devnet collateral · settlement backed by
              TxLINE proofs
            </footer>
          </WalletProvider>
        </LiveProvider>
      </body>
    </html>
  );
}
