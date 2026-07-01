"use client";

import clsx from "clsx";
import { STATUS_LABELS, STATUS_TONE } from "@/lib/format";

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  const live = status === "live";
  return (
    <span className={clsx("chip", STATUS_TONE[status] ?? STATUS_TONE.open, className)}>
      {live && <span className="live-dot inline-block h-1.5 w-1.5 rounded-full bg-red-400" />}
      {STATUS_LABELS[status] ?? status}
    </span>
  );
}

export function ProbBar({
  segments,
}: {
  segments: { id: string; label: string; pct: number; tone?: string }[];
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex h-2 w-full overflow-hidden rounded-full bg-white/5">
        {segments.map((s) => (
          <div
            key={s.id}
            className={clsx("h-full", s.tone ?? "bg-grass-500/70")}
            style={{ width: `${Math.max(2, s.pct * 100)}%` }}
            title={`${s.label} ${(s.pct * 100).toFixed(0)}%`}
          />
        ))}
      </div>
    </div>
  );
}

export function Stat({ label, value, sub }: { label: string; value: React.ReactNode; sub?: string }) {
  return (
    <div className="card px-3 py-2">
      <div className="label">{label}</div>
      <div className="text-lg font-semibold leading-tight">{value}</div>
      {sub && <div className="text-xs text-chalk/50">{sub}</div>}
    </div>
  );
}

export function Mono({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={clsx("mono break-all text-chalk/70", className)}>{children}</span>;
}

export function Spinner() {
  return (
    <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-white/20 border-t-grass-400" />
  );
}
