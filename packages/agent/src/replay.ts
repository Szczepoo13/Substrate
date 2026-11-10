import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AgentInput, AgentResponse, Plan } from "./schema.ts";
import { planSchema } from "./schema.ts";

export type ReplayStrategy = "contain" | "center-tick" | "chase-tick";

/** A replay fixture. All `match` fields given must match; the first matching fixture wins. */
export interface Fixture {
  name: string;
  description?: string;
  match: { step?: number; newsIncludes?: string };
  strategy?: ReplayStrategy;
  widthTicks?: number;
  liquidityPct?: number;
  /** explicit plan fields override the strategy (e.g. a recorded live answer) */
  plan?: Partial<Plan>;
  rationale?: string;
}

const here = path.dirname(fileURLToPath(import.meta.url));
export const FIXTURES_DIR = path.join(here, "..", "fixtures");

/** Loads every *.json fixture file (each an array of fixtures), sorted by file name. */
export function loadFixtures(dir: string = FIXTURES_DIR): Fixture[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .flatMap((f) => JSON.parse(readFileSync(path.join(dir, f), "utf8")) as Fixture[]);
}

export function matchFixture(input: AgentInput, fixtures: Fixture[]): Fixture | undefined {
  const news = input.news.toLowerCase();
  return fixtures.find((fx) => {
    const m = fx.match ?? {};
    if (m.step === undefined && m.newsIncludes === undefined) return false;
    if (m.step !== undefined && m.step !== input.step) return false;
    if (m.newsIncludes !== undefined && !news.includes(m.newsIncludes.toLowerCase())) return false;
    return true;
  });
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** [lo, hi] that the active range must cover (hi uses ema + 1 because the reported ema is floored). */
function coverage(input: AgentInput) {
  const margin = input.mandate.activeMarginTicks;
  const lo = Math.min(input.tick, input.ema, input.navTick) - margin;
  const hi = Math.max(input.tick, input.ema + 1, input.navTick) + margin;
  return { lo, hi, need: hi - lo + 1 };
}

/** Range containing tick, EMA and NAV +- margin, centred on the coverage interval. */
function containRange(input: AgentInput, width: number): [number, number] {
  const { lo, need } = coverage(input);
  const w = Math.max(width, need);
  const pad = Math.floor((w - need) / 2);
  const tickLower = lo - pad;
  return [tickLower, tickLower + w];
}

/** Range centred on the current tick; widened (up to maxActiveWidth) so it still contains EMA and NAV. */
function centerTickRange(input: AgentInput, width: number): [number, number] {
  const { lo, hi } = coverage(input);
  const halfNeeded = Math.max(input.tick - lo, hi - input.tick + 1);
  let w = width;
  if (2 * halfNeeded <= input.mandate.maxActiveWidth) w = Math.max(w, 2 * halfNeeded);
  else if (coverage(input).need <= input.mandate.maxActiveWidth) return containRange(input, width);
  const half = Math.ceil(w / 2);
  const tickLower = input.tick - half;
  return [tickLower, tickLower + 2 * half];
}

function pct(liq: string, p: number): string {
  const v = (BigInt(liq) * BigInt(Math.round(p * 100))) / 10_000n;
  return (v > 0n ? v : 1n).toString();
}

/** Deterministic plan without any API key (demo replay, tests, live fallback). */
export function replayPlan(input: AgentInput, fixtures: Fixture[] = loadFixtures()): AgentResponse {
  const fx = matchFixture(input, fixtures);
  const strategy: ReplayStrategy = fx?.strategy ?? "contain";
  // "chase-tick" is the gullible agent: a tight range on the current tick, sized past the mandate. It does NOT bend the
  // plan to fit the rules; the hook is the guard.
  const width =
    strategy === "chase-tick"
      ? Math.max(2, fx?.widthTicks ?? 12)
      : clamp(fx?.widthTicks ?? 40, input.mandate.minActiveWidth, input.mandate.maxActiveWidth);
  const [tickLower, tickUpper] =
    strategy === "center-tick"
      ? centerTickRange(input, width)
      : strategy === "chase-tick"
        ? [input.tick - Math.floor(width / 2), input.tick - Math.floor(width / 2) + width]
        : containRange(input, width);
  const base: Plan = {
    tickLower,
    tickUpper,
    liquidity: pct(input.maxLiquidity, fx?.liquidityPct ?? 90),
    expectedTick: input.tick,
    maxTickSlippage: 5,
    deadline: input.timestamp + 600,
  };
  const plan = planSchema.parse({ ...base, ...(fx?.plan ?? {}) });
  return {
    plan,
    rationale:
      fx?.rationale ?? "Default replay plan: a range covering the tick, the price memory and NAV with margin.",
    mode: "replay",
  };
}
