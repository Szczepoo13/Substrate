import { z } from "zod";

const int = z.number().int();
const decimal = z.string().regex(/^\d+$/, "decimal integer string");

export const mandateSummarySchema = z.object({
  minActiveWidth: int,
  maxActiveWidth: int,
  activeMarginTicks: int,
  maxActiveRatio: int,
});

/** What the allocator sees each step (pool ticks: c0 = USDe, c1 = sUSDe, higher tick = sUSDe cheaper). */
export const agentInputSchema = z.object({
  step: int,
  blockNumber: decimal,
  timestamp: int,
  tick: int,
  prevClose: int,
  ema: int,
  navTick: int,
  bandLo: int,
  bandHi: int,
  mandate: mandateSummarySchema,
  /** largest active liquidity the ratio allows against the current base (liquidity units, decimal) */
  maxLiquidity: decimal,
  news: z.string(),
});
export type AgentInput = z.infer<typeof agentInputSchema>;

export const UINT16_MAX = 65_535;
export const UINT64_MAX = 18_446_744_073_709_551_615n;
export const UINT128_MAX = (1n << 128n) - 1n;
export const MIN_TICK = -887_272;
export const MAX_TICK = 887_272;

/** Mirrors the Solidity `Plan` struct. liquidity is a decimal string (uint128). */
export const planSchema = z
  .object({
    tickLower: int.min(MIN_TICK).max(MAX_TICK),
    tickUpper: int.min(MIN_TICK).max(MAX_TICK),
    liquidity: decimal.refine((s) => {
      const v = BigInt(s);
      return v > 0n && v <= UINT128_MAX;
    }, "liquidity must be in (0, 2^128)"),
    expectedTick: int.min(MIN_TICK).max(MAX_TICK),
    maxTickSlippage: int.min(0).max(UINT16_MAX),
    deadline: int.min(0),
  })
  .refine((p) => p.tickUpper > p.tickLower, { message: "tickUpper must be > tickLower", path: ["tickUpper"] });
export type Plan = z.infer<typeof planSchema>;

export const agentResponseSchema = z.object({
  plan: planSchema,
  rationale: z.string(),
  mode: z.enum(["replay", "live"]),
});
export type AgentResponse = z.infer<typeof agentResponseSchema>;
