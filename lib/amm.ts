// ─────────────────────────────────────────────────────────────────────────────
// LMSR automated market maker — the Polymarket/Kalshi-style pricing engine.
//
// Each market holds a share-quantity vector `q` (one entry per outcome) and a
// liquidity parameter `b`. Prices are always a valid probability distribution
// that sums to 1, and they move continuously as people trade:
//
//   price_i(q) = exp(q_i/b) / Σ_j exp(q_j/b)
//   C(q)       = b · ln( Σ_j exp(q_j/b) )              (cost function)
//   buy Δ of i => cost = C(q + Δ·e_i) − C(q)
//   sell Δ of i => proceeds = C(q) − C(q − Δ·e_i)
//
// Winning shares redeem at 1 unit of collateral (100¢) at settlement; losing
// shares are worth 0. Prices ARE the implied probabilities.
// ─────────────────────────────────────────────────────────────────────────────

/** Numerically stable log-sum-exp over q_i / b. */
function logSumExp(q: number[], b: number): number {
  const scaled = q.map((x) => x / b);
  const max = Math.max(...scaled);
  let sum = 0;
  for (const s of scaled) sum += Math.exp(s - max);
  return max + Math.log(sum);
}

/** LMSR cost function C(q). */
export function cost(q: number[], b: number): number {
  return b * logSumExp(q, b);
}

/** Current prices (probabilities), summing to 1. */
export function prices(q: number[], b: number): number[] {
  const scaled = q.map((x) => x / b);
  const max = Math.max(...scaled);
  const exps = scaled.map((s) => Math.exp(s - max));
  const total = exps.reduce((a, x) => a + x, 0);
  return exps.map((e) => e / total);
}

/** Cost to buy `shares` of outcome `i` (shares may be negative to sell). */
export function tradeCost(q: number[], b: number, i: number, shares: number): number {
  const q2 = q.slice();
  q2[i] += shares;
  return cost(q2, b) - cost(q, b);
}

export interface BuyQuote {
  shares: number;
  cost: number; // collateral spent (in whole units, same scale as budget)
  avgPrice: number; // cost / shares, in [0,1]
  pricesBefore: number[];
  pricesAfter: number[];
}

/**
 * How many shares of outcome `i` a `budget` buys. LMSR cost is strictly
 * increasing and convex in shares, so we binary-search the share count whose
 * cost equals the budget. `budget` and returned `cost` share the same unit.
 */
export function sharesForBudget(q: number[], b: number, i: number, budget: number): BuyQuote {
  const pricesBefore = prices(q, b);
  if (budget <= 0) {
    return { shares: 0, cost: 0, avgPrice: pricesBefore[i], pricesBefore, pricesAfter: pricesBefore };
  }
  // Upper bound: at worst you pay ~1 per share, so budget/priceFloor shares.
  let lo = 0;
  let hi = Math.max(1, budget / Math.max(pricesBefore[i], 1e-6)) * 1.5 + 1;
  // Expand hi until its cost exceeds budget (safety for extreme params).
  let guard = 0;
  while (tradeCost(q, b, i, hi) < budget && guard++ < 60) hi *= 2;
  for (let iter = 0; iter < 80; iter++) {
    const mid = (lo + hi) / 2;
    const c = tradeCost(q, b, i, mid);
    if (c < budget) lo = mid;
    else hi = mid;
  }
  const shares = (lo + hi) / 2;
  const c = tradeCost(q, b, i, shares);
  const q2 = q.slice();
  q2[i] += shares;
  return {
    shares,
    cost: c,
    avgPrice: shares > 0 ? c / shares : pricesBefore[i],
    pricesBefore,
    pricesAfter: prices(q2, b),
  };
}

export interface SellQuote {
  shares: number;
  proceeds: number;
  avgPrice: number;
  pricesBefore: number[];
  pricesAfter: number[];
}

/** Proceeds from selling `shares` (>0) of outcome `i` back to the maker. */
export function sellShares(q: number[], b: number, i: number, shares: number): SellQuote {
  const pricesBefore = prices(q, b);
  const proceeds = -tradeCost(q, b, i, -shares); // cost of negative shares is negative
  const q2 = q.slice();
  q2[i] -= shares;
  return {
    shares,
    proceeds,
    avgPrice: shares > 0 ? proceeds / shares : pricesBefore[i],
    pricesBefore,
    pricesAfter: prices(q2, b),
  };
}

/**
 * Worst-case subsidy the market maker can lose = b · ln(N). We seed each
 * market's escrow with at least this much so every winning share can redeem.
 */
export function maxSubsidy(b: number, numOutcomes: number): number {
  return b * Math.log(numOutcomes);
}
