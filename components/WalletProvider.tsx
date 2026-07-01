"use client";

// Lightweight wallet identity. Uses an injected Solana wallet (Phantom etc.) if
// present, otherwise mints a persistent "demo wallet" keypair in localStorage so
// judges can use the full flow without installing anything. Identity only — the
// off-chain settlement path records positions by address and does not sign txs.

import { Keypair, PublicKey } from "@solana/web3.js";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

interface WalletState {
  wallet: string | null;
  connected: boolean;
  isDemo: boolean;
  connecting: boolean;
  connect: () => Promise<void>;
  connectDemo: () => void;
  disconnect: () => void;
}

const WalletCtx = createContext<WalletState | null>(null);
const DEMO_KEY = "fwm.demoWallet";

declare global {
  interface Window {
    solana?: { isPhantom?: boolean; connect: () => Promise<{ publicKey: PublicKey }>; disconnect?: () => Promise<void> };
  }
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [wallet, setWallet] = useState<string | null>(null);
  const [isDemo, setIsDemo] = useState(false);
  const [connecting, setConnecting] = useState(false);

  // Restore a demo wallet on load (so positions persist for the user).
  useEffect(() => {
    if (typeof window === "undefined") return; // defensive: never touch storage on the server
    const saved = localStorage.getItem(DEMO_KEY);
    if (saved) {
      setWallet(saved);
      setIsDemo(true);
    }
  }, []);

  const connectDemo = useCallback(() => {
    let addr = localStorage.getItem(DEMO_KEY);
    if (!addr) {
      addr = Keypair.generate().publicKey.toBase58();
      localStorage.setItem(DEMO_KEY, addr);
    }
    setWallet(addr);
    setIsDemo(true);
  }, []);

  const connect = useCallback(async () => {
    setConnecting(true);
    try {
      if (typeof window !== "undefined" && window.solana?.isPhantom) {
        const res = await window.solana.connect();
        setWallet(res.publicKey.toString());
        setIsDemo(false);
      } else {
        connectDemo();
      }
    } catch {
      // user rejected or no wallet — fall back to demo
      connectDemo();
    } finally {
      setConnecting(false);
    }
  }, [connectDemo]);

  const disconnect = useCallback(() => {
    setWallet(null);
    setIsDemo(false);
    try {
      window.solana?.disconnect?.();
    } catch {
      /* ignore */
    }
  }, []);

  const value = useMemo<WalletState>(
    () => ({ wallet, connected: !!wallet, isDemo, connecting, connect, connectDemo, disconnect }),
    [wallet, isDemo, connecting, connect, connectDemo, disconnect],
  );

  return <WalletCtx.Provider value={value}>{children}</WalletCtx.Provider>;
}

export function useWallet(): WalletState {
  const ctx = useContext(WalletCtx);
  if (!ctx) throw new Error("useWallet must be used within WalletProvider");
  return ctx;
}
