/** Float tick math for DISPLAY only (live-mode holdings, depth bars). Accounting numbers come from the chain/report. */

export const sqrtAt = (tick: number) => Math.pow(1.0001, tick / 2);

/** Token amounts (in raw units, same scale as L) of liquidity L in [l, u) at tick t. */
export function amountsAt(L: number, l: number, u: number, t: number): { a0: number; a1: number } {
  if (L <= 0 || l >= u) return { a0: 0, a1: 0 };
  const sa = sqrtAt(l);
  const sb = sqrtAt(u);
  const sp = sqrtAt(t);
  if (sp <= sa) return { a0: (L * (sb - sa)) / (sa * sb), a1: 0 };
  if (sp >= sb) return { a0: 0, a1: L * (sb - sa) };
  return { a0: (L * (sb - sp)) / (sp * sb), a1: L * (sp - sa) };
}

/** token0 -> token1 at tick t (price token1/token0 = 1.0001^t). */
export const toToken1 = (a0: number, t: number) => a0 * Math.pow(1.0001, t);
