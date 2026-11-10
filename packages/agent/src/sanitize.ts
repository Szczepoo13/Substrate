import { MAX_TICK, MIN_TICK, UINT128_MAX, UINT16_MAX, type AgentInput, type Plan } from "./schema.ts";

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const toInt = (v: unknown, fallback: number) => {
  const n = typeof v === "string" ? Number(v) : (v as number);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
};

/**
 * Makes a plan well-formed for the Solidity struct: integer ticks in range, tickUpper > tickLower,
 * liquidity a positive uint128, slippage a uint16, deadline in the future.
 * It does NOT move the range or shrink liquidity into mandate compliance: the hook is the guard.
 */
export function sanitize(plan: Partial<Record<keyof Plan, unknown>>, input: AgentInput): Plan {
  const tickLower = clamp(toInt(plan.tickLower, input.tick), MIN_TICK, MAX_TICK - 1);
  let tickUpper = clamp(toInt(plan.tickUpper, tickLower + 1), MIN_TICK, MAX_TICK);
  if (tickUpper <= tickLower) tickUpper = tickLower + 1;

  let liquidity: bigint;
  try {
    const raw = typeof plan.liquidity === "number" ? BigInt(Math.trunc(plan.liquidity)) : BigInt(String(plan.liquidity));
    liquidity = raw;
  } catch {
    liquidity = 1n;
  }
  if (liquidity <= 0n) liquidity = 1n;
  if (liquidity > UINT128_MAX) liquidity = UINT128_MAX;

  const expectedTick = clamp(toInt(plan.expectedTick, input.tick), MIN_TICK, MAX_TICK);
  const maxTickSlippage = clamp(toInt(plan.maxTickSlippage, 5), 0, UINT16_MAX);
  let deadline = toInt(plan.deadline, input.timestamp + 600);
  if (deadline <= input.timestamp) deadline = input.timestamp + 600;
  if (deadline > Number.MAX_SAFE_INTEGER) deadline = input.timestamp + 600;

  return { tickLower, tickUpper, liquidity: liquidity.toString(), expectedTick, maxTickSlippage, deadline };
}
