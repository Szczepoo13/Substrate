/**
 * The mandate builder's numbers on real history: the Mandate Replay of the published studies (src/builder-input.ts in
 * packages/adherence), rerun with the visitor's price rules. At the published rules it gives the published counts.
 */
import { scoreMandate, type BuilderInput, type BuilderScore } from "@adh/builder-input.ts";
import type { ReplayMandate } from "@adh/mandate-replay.ts";
import type { PriceRules } from "./playground/custom";

/** the 8 most active managers of the Uniswap v3 wstETH/WETH 0.01% pool, 30 days (make lp-replay) */
export const HONEST = "lp-replay-wsteth";
/** the four Gamma vaults the attacker hit on 04.01.2024: their ordinary work before it, and the attack (make incidents) */
export const GAMMA = ["gamma-gdai-dai", "gamma-camelot-usdt-usdce", "gamma-ramses-usdc-usdce", "gamma-camelot-wsteth-weth"];
export const BUILDER_FILES = [HONEST, ...GAMMA];

/** the published replays' rules outside the price rules: the range rules aren't scored there (an LP shaped unlike
 *  a mandate vault fails them by construction), so only the four price rules change here */
export function replayMandate(p: PriceRules): ReplayMandate {
  return {
    ...p,
    minActiveWidth: 1,
    maxActiveWidth: 1_000_000,
    activeMarginTicks: 0,
    activeCooldownSec: 0,
    baseDriftTicks: 10,
    maxActiveRatio: 12,
    maxLpValue: (1n << 128n) - 1n,
    emaTauSec: 600,
    maxMovePerSecQ: 2 ** 31,
    maxOracleAgeSec: 86_400,
  };
}

export interface BuilderResult {
  /** real managers' moves held back by these rules */
  honest: BuilderScore;
  /** Gamma's vaults: their ordinary moves before the attack, and the attacker's deposits */
  gamma: BuilderScore;
}

function add(a: BuilderScore, b: BuilderScore): BuilderScore {
  const byReason = { ...a.byReason };
  for (const [k, n] of Object.entries(b.byReason)) byReason[k] = (byReason[k] ?? 0) + n;
  return { moves: a.moves + b.moves, held: a.held + b.held, byReason, marks: a.marks + b.marks, refused: a.refused + b.refused };
}

export function scoreRules(inputs: Record<string, BuilderInput>, p: PriceRules): BuilderResult {
  const m = replayMandate(p);
  const zero: BuilderScore = { moves: 0, held: 0, byReason: {}, marks: 0, refused: 0 };
  return {
    honest: scoreMandate(inputs[HONEST], m),
    gamma: GAMMA.map((n) => scoreMandate(inputs[n], m)).reduce(add, zero),
  };
}
