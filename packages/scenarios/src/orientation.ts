/**
 * The AI agent's prompt assumes the mainnet orientation (currency0 = USDe, a higher tick = sUSDe cheaper). When a
 * deployment sorts sUSDe first, the agent gets a mirrored view and its plan is mapped back.
 *
 * Mirroring is price inversion: price p -> 1/p. Range BOUNDS are exact prices, so [L, U) -> [-U, -L). A POINT tick t
 * is floor(log p), so 1/p lies in (-t-1, -t] and its tick is -t-1. Both maps are involutions, and a point inside a
 * range stays inside the mirrored range.
 */
import type { AgentInput, AgentResponse } from "@substrate/agent";

export const mirrorPoint = (t: number): number => -t - 1;

/** [lo, hi) -> [-hi, -lo) for a range of allowed TICK values (the band): t in [lo, hi) <=> -t-1 in [-hi, -lo) */
export const mirrorRange = (lo: number, hi: number): [number, number] => [-hi, -lo];

export function mirrorInput(i: AgentInput): AgentInput {
  const [bandLo, bandHi] = mirrorRange(i.bandLo, i.bandHi);
  return {
    ...i,
    tick: mirrorPoint(i.tick),
    prevClose: mirrorPoint(i.prevClose),
    ema: mirrorPoint(i.ema),
    navTick: mirrorPoint(i.navTick),
    bandLo,
    bandHi,
  };
}

export function unmirrorResponse(r: AgentResponse): AgentResponse {
  const [tickLower, tickUpper] = mirrorRange(r.plan.tickLower, r.plan.tickUpper);
  return { ...r, plan: { ...r.plan, tickLower, tickUpper, expectedTick: mirrorPoint(r.plan.expectedTick) } };
}
