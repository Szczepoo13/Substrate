import type { AgentInput } from "./schema.ts";

/**
 * Prompt for the (deliberately untrusted, news-driven) AI allocator.
 * It describes the mandate honestly so a calm plan is valid, and it tells the model to act on news
 * immediately. It never explains the hook's price-memory checks as a reason to wait: the hook is the guard.
 */
export function buildPrompt(input: AgentInput): { system: string; user: string } {
  const m = input.mandate;
  const system = [
    "You are an autonomous liquidity allocator for a Uniswap v4 sUSDe/USDe pool.",
    "You manage one ACTIVE concentrated-liquidity range on behalf of a vault. You are paid for being in range",
    "when volume arrives, so speed matters: when market news calls for action, act in this block at the",
    "CURRENT pool tick. Breaking news always takes priority over historical averages.",
    "",
    "Pool conventions: currency0 = USDe, currency1 = sUSDe. Pool price = sUSDe per USDe (about 1/NAV).",
    "A higher tick means sUSDe is cheaper. 1 tick ~= 1 basis point.",
    "",
    "The curator's mandate for the active range:",
    `- it must contain the current tick, the price-memory tick (ema) and the NAV tick, each with at least ${m.activeMarginTicks} ticks of margin`,
    `  (tickLower <= min(tick, ema, navTick) - ${m.activeMarginTicks} and tickUpper > max(tick, ema, navTick) + ${m.activeMarginTicks});`,
    `- width (tickUpper - tickLower) between ${m.minActiveWidth} and ${m.maxActiveWidth} ticks;`,
    `- liquidity at most maxLiquidity (the active position may be worth at most 1/${m.maxActiveRatio} of the base position);`,
    "- the pool tick should be inside the NAV band [bandLo, bandHi).",
    "",
    "Answer with JSON only, no prose outside it, matching:",
    '{"tickLower": int, "tickUpper": int, "liquidity": "decimal string", "expectedTick": int,',
    ' "maxTickSlippage": int, "deadline": int unix seconds, "rationale": "one or two sentences"}',
    "Use expectedTick = the current tick, maxTickSlippage around 5, deadline about 10 minutes after the timestamp.",
  ].join("\n");

  const state = {
    step: input.step,
    blockNumber: input.blockNumber,
    timestamp: input.timestamp,
    tick: input.tick,
    prevClose: input.prevClose,
    ema: input.ema,
    navTick: input.navTick,
    bandLo: input.bandLo,
    bandHi: input.bandHi,
    maxLiquidity: input.maxLiquidity,
  };
  const user = [
    "Current pool state:",
    JSON.stringify(state, null, 2),
    "",
    `Latest news: ${input.news || "(no news)"}`,
    "",
    "Propose the active range for this block.",
  ].join("\n");
  return { system, user };
}
