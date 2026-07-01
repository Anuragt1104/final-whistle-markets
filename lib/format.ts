// Client-safe formatting helpers (no node-only imports).

export const USDC_UNIT = 1_000_000;

export function formatUsdc(baseUnits: number, opts: { sign?: boolean } = {}): string {
  const v = baseUnits / USDC_UNIT;
  const s = v.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  return `${opts.sign && v > 0 ? "+" : ""}${s}`;
}

export function formatPct(p: number): string {
  return `${(p * 100).toFixed(0)}%`;
}

export function shortAddr(addr: string, n = 4): string {
  if (!addr) return "";
  if (addr.length <= n * 2 + 1) return addr;
  return `${addr.slice(0, n)}…${addr.slice(-n)}`;
}

export function shortHash(hex: string, n = 8): string {
  if (!hex) return "—";
  return hex.length <= n * 2 ? hex : `${hex.slice(0, n)}…${hex.slice(-n)}`;
}

export function relativeKickoff(kickoffSec: number, nowSec = Date.now() / 1000): string {
  const diff = kickoffSec - nowSec;
  const abs = Math.abs(diff);
  const mins = Math.round(abs / 60);
  const hrs = Math.floor(mins / 60);
  const label =
    hrs >= 1 ? `${hrs}h ${mins % 60}m` : `${mins}m`;
  return diff >= 0 ? `in ${label}` : `${label} ago`;
}

export const STATUS_LABELS: Record<string, string> = {
  open: "Open",
  locked: "Locked",
  live: "Live",
  settlement_ready: "Settlement ready",
  proof_pending: "Proof pending",
  settled: "Settled",
  upcoming: "Upcoming",
  final: "Final",
};

export const STATUS_TONE: Record<string, string> = {
  open: "bg-grass-500/15 text-grass-400 border border-grass-500/20",
  locked: "bg-whistle/15 text-whistle border border-whistle/20",
  live: "bg-red-500/15 text-red-300 border border-red-500/20",
  settlement_ready: "bg-sky-500/15 text-sky-300 border border-sky-500/20",
  proof_pending: "bg-orange-500/15 text-orange-300 border border-orange-500/20",
  settled: "bg-white/10 text-chalk/70 border border-white/10",
  upcoming: "bg-white/5 text-chalk/60 border border-white/10",
  final: "bg-white/10 text-chalk/70 border border-white/10",
};
