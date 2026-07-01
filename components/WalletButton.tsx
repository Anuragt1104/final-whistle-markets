"use client";

import { useWallet } from "./WalletProvider";
import { shortAddr } from "@/lib/format";

export function WalletButton() {
  const { wallet, connected, isDemo, connecting, connect, disconnect } = useWallet();

  if (connected && wallet) {
    return (
      <div className="flex items-center gap-2">
        <div className="hidden text-right sm:block">
          <div className="mono text-chalk">{shortAddr(wallet, 4)}</div>
          <div className="text-[10px] uppercase tracking-wide text-chalk/40">
            {isDemo ? "demo wallet" : "connected"}
          </div>
        </div>
        <button className="btn-ghost" onClick={disconnect}>
          Disconnect
        </button>
      </div>
    );
  }

  return (
    <button className="btn-primary" onClick={connect} disabled={connecting}>
      {connecting ? "Connecting…" : "Connect wallet"}
    </button>
  );
}
