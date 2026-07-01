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

/** Tiny SVG sparkline over a 0..1 series. Colored green/red by net direction. */
export function Sparkline({
  series,
  width = 96,
  height = 28,
}: {
  series: number[];
  width?: number;
  height?: number;
}) {
  if (series.length < 2) return <div style={{ width, height }} />;
  const min = Math.min(...series);
  const max = Math.max(...series);
  const span = Math.max(1e-6, max - min);
  const pts = series.map((v, i) => {
    const x = (i / (series.length - 1)) * width;
    const y = height - ((v - min) / span) * (height - 4) - 2;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const up = series[series.length - 1] >= series[0];
  const stroke = up ? "#3ddc84" : "#f87171";
  return (
    <svg width={width} height={height} className="overflow-visible">
      <polyline points={pts.join(" ")} fill="none" stroke={stroke} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

export function ChangeChip({ delta }: { delta: number }) {
  const up = delta >= 0;
  return (
    <span className={clsx("tabular-nums text-xs font-medium", up ? "text-grass-400" : "text-red-400")}>
      {up ? "▲" : "▼"} {Math.abs(delta * 100).toFixed(1)}
    </span>
  );
}
