// Parimutuel pool math. Winners split the entire market pool pro-rata to their
// stake. No house fee (transparent for the demo). If nobody backed the winning
// outcome, every position is refunded its stake (a "push").

import type { Position } from "./types";

export interface PayoutResult {
  /** positionId -> payout in base units (winners only; losers get 0). */
  payouts: Record<string, number>;
  totalPool: number;
  winningPool: number;
  losingPool: number;
  winners: number;
  isPush: boolean;
}

export function computePayouts(
  positions: Position[],
  pools: Record<string, number>,
  winningOutcome: string,
): PayoutResult {
  const totalPool = Object.values(pools).reduce((a, b) => a + b, 0);
  const winningPool = pools[winningOutcome] ?? 0;
  const losingPool = totalPool - winningPool;

  const payouts: Record<string, number> = {};
  let winners = 0;

  // Push: refund all stakes when there is no winning-side liquidity.
  const isPush = winningPool === 0;

  // Track winners so we can redistribute flooring dust and conserve the pool.
  let topWinnerId: string | null = null;
  let topWinnerAmount = -1;
  let distributed = 0;

  for (const p of positions) {
    if (isPush) {
      payouts[p.positionId] = p.amount;
      continue;
    }
    if (p.outcome === winningOutcome) {
      // share of total pool proportional to stake within the winning pool
      const share = Math.floor((p.amount / winningPool) * totalPool);
      payouts[p.positionId] = share;
      distributed += share;
      winners++;
      // deterministic dust recipient: largest stake, tie-break by id
      if (p.amount > topWinnerAmount || (p.amount === topWinnerAmount && (topWinnerId === null || p.positionId < topWinnerId))) {
        topWinnerAmount = p.amount;
        topWinnerId = p.positionId;
      }
    } else {
      payouts[p.positionId] = 0;
    }
  }

  // Flooring leaves up to (winners - 1) base units of dust. Conserve the pool
  // by handing the remainder to the largest winning position.
  if (!isPush && topWinnerId !== null) {
    const dust = totalPool - distributed;
    if (dust > 0) payouts[topWinnerId] += dust;
  }

  return { payouts, totalPool, winningPool, losingPool, winners, isPush };
}

/** Implied probability per outcome from current pool sizes (uniform if empty). */
export function impliedProbabilities(
  outcomeIds: string[],
  pools: Record<string, number>,
): Record<string, number> {
  const total = outcomeIds.reduce((a, id) => a + (pools[id] ?? 0), 0);
  const out: Record<string, number> = {};
  for (const id of outcomeIds) {
    out[id] = total > 0 ? (pools[id] ?? 0) / total : 1 / outcomeIds.length;
  }
  return out;
}
