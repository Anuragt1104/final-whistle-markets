"use client";

// Match-page celebration layer: a broadcast GOAL banner + confetti burst when
// the score changes, and a small amber toast when a new Moment opens. Pure
// client-side reaction to live state — cosmetic only, respects reduced motion.

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";

interface Score {
  home: number;
  away: number;
}

const CONFETTI_COLORS = ["#FFB800", "#3DDC84", "#F2F5F9", "#FF4B44"];

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Lightweight canvas confetti — ~2s burst, no dependencies. */
function burstConfetti(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = window.innerWidth * dpr;
  canvas.height = window.innerHeight * dpr;
  ctx.scale(dpr, dpr);

  const W = window.innerWidth;
  const H = window.innerHeight;
  const parts = Array.from({ length: 140 }, () => ({
    x: W / 2 + (Math.random() - 0.5) * W * 0.4,
    y: H * 0.28,
    vx: (Math.random() - 0.5) * 14,
    vy: -6 - Math.random() * 9,
    size: 4 + Math.random() * 5,
    color: CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)],
    rot: Math.random() * Math.PI,
    vr: (Math.random() - 0.5) * 0.3,
  }));

  const started = performance.now();
  let raf = 0;
  const tick = (t: number) => {
    const elapsed = t - started;
    ctx.clearRect(0, 0, W, H);
    for (const p of parts) {
      p.vy += 0.35; // gravity
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vr;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.globalAlpha = Math.max(0, 1 - elapsed / 2200);
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6);
      ctx.restore();
    }
    if (elapsed < 2300) raf = requestAnimationFrame(tick);
    else ctx.clearRect(0, 0, W, H);
  };
  raf = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(raf);
}

export function Celebration({
  homeTeam,
  awayTeam,
  score,
  openMomentTitles,
}: {
  homeTeam: string;
  awayTeam: string;
  score: Score;
  openMomentTitles: string[];
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const mounted = useRef(false);
  const prevScore = useRef<Score | null>(null);
  const prevMoments = useRef<Set<string> | null>(null);
  const [banner, setBanner] = useState<{ team: string; line: string } | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    mounted.current = true;
  }, []);

  // GOAL: score increased → banner + confetti. Never on first paint (a match
  // already at 2-1 when you open the page shouldn't celebrate old goals).
  useEffect(() => {
    const prev = prevScore.current;
    prevScore.current = score;
    if (!prev || !mounted.current) return;
    const homeUp = score.home > prev.home;
    const awayUp = score.away > prev.away;
    if (!homeUp && !awayUp) return;
    const team = homeUp ? homeTeam : awayTeam;
    setBanner({ team, line: `${homeTeam} ${score.home}–${score.away} ${awayTeam}` });
    if (!prefersReducedMotion() && canvasRef.current) burstConfetti(canvasRef.current);
    const t = setTimeout(() => setBanner(null), 3600);
    return () => clearTimeout(t);
  }, [score.home, score.away, homeTeam, awayTeam]); // eslint-disable-line react-hooks/exhaustive-deps

  // New Moment opened → toast (skip whatever was already open on first paint).
  useEffect(() => {
    const prev = prevMoments.current;
    prevMoments.current = new Set(openMomentTitles);
    if (prev === null) return; // first paint
    const fresh = openMomentTitles.find((t) => !prev.has(t));
    if (!fresh) return;
    setToast(fresh);
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [openMomentTitles]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <canvas ref={canvasRef} className="pointer-events-none fixed inset-0 z-50" />
      <AnimatePresence>
        {banner && (
          <motion.div
            initial={{ y: -80, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: -80, opacity: 0 }}
            transition={{ type: "spring", stiffness: 320, damping: 24 }}
            className="pointer-events-none fixed inset-x-0 top-16 z-50 flex justify-center"
          >
            <div className="rounded-2xl border border-board-500/50 bg-night-900/95 px-6 py-3 text-center shadow-moment">
              <div className="display text-4xl leading-none text-board-400">
                GOAL — {banner.team.toUpperCase()}
              </div>
              <div className="mt-1 text-sm font-semibold text-chalk/80">{banner.line}</div>
            </div>
          </motion.div>
        )}
        {toast && !banner && (
          <motion.div
            key={toast}
            initial={{ y: 40, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ opacity: 0 }}
            className="pointer-events-none fixed inset-x-0 bottom-8 z-50 flex justify-center"
          >
            <div className="rounded-xl border border-board-500/40 bg-night-900/95 px-4 py-2">
              <span className="display text-lg text-board-400">⚡ {toast}</span>
              <span className="ml-2 text-xs text-muted">moment open — call it before it locks</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
