import type { Metadata } from "next";
import "@fontsource/barlow-condensed/400.css";
import "@fontsource/barlow-condensed/600.css";
import "@fontsource/barlow-condensed/700.css";
import "@fontsource/inter-tight/400.css";
import "@fontsource/inter-tight/600.css";
import "@fontsource/jetbrains-mono/400.css";
import "./globals.css";
import { WalletProvider } from "@/components/WalletProvider";
import { LiveProvider } from "@/components/LiveProvider";
import { BroadcastShell } from "@/components/BroadcastShell";

export const metadata: Metadata = {
  title: "Final Whistle — high-frequency sports exchange",
  description:
    "Living Market Graph for the World Cup: trade probabilities as TxLINE events reprice markets, stream-settle micro-markets, and unlock escrow via trustless Solana CPI into Txoracle validate_stat.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen font-sans">
        <LiveProvider>
          <WalletProvider>
            <BroadcastShell>{children}</BroadcastShell>
          </WalletProvider>
        </LiveProvider>
      </body>
    </html>
  );
}
