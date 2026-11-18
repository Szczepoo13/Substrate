import { test } from "node:test";
import assert from "node:assert/strict";
import { mirrorInput, mirrorPoint, mirrorRange, unmirrorResponse } from "../src/orientation.ts";

const inside = (t: number, [lo, hi]: [number, number]) => t >= lo && t < hi;

test("mirroring is an involution for points and ranges", () => {
  for (const t of [-2300, -1, 0, 1, 2291]) assert.equal(mirrorPoint(mirrorPoint(t)), t);
  for (const r of [[-10, 31], [2250, 2300], [0, 1]] as [number, number][]) assert.deepEqual(mirrorRange(...mirrorRange(...r)), r);
});

test("a tick inside a range stays inside after mirroring, edges included", () => {
  for (const [lo, hi] of [[2250, 2300], [-10, 31], [5, 6]] as [number, number][]) {
    for (let t = lo - 3; t < hi + 3; t++) assert.equal(inside(mirrorPoint(t), mirrorRange(lo, hi)), inside(t, [lo, hi]), `t=${t} in [${lo},${hi})`);
  }
});

test("an agent plan made on the mirrored view covers the real ticks it covered there", () => {
  const real = { step: 0, blockNumber: "1", timestamp: 0, tick: 2263, prevClose: 2263, ema: 2290, navTick: 2291, bandLo: 2281, bandHi: 2322, mandate: { minActiveWidth: 30, maxActiveWidth: 60, activeMarginTicks: 5, maxActiveRatio: 12 }, maxLiquidity: "1", news: "" };
  const seen = mirrorInput(real);
  assert.ok(inside(seen.tick, [seen.bandLo, seen.bandHi]) === inside(real.tick, [real.bandLo, real.bandHi]));
  // the agent covers its view's tick, EMA and NAV exactly at the edges (margin 0): [min, max + 1)
  const lo = Math.min(seen.tick, seen.ema, seen.navTick);
  const hi = Math.max(seen.tick, seen.ema, seen.navTick) + 1;
  const back = unmirrorResponse({ plan: { tickLower: lo, tickUpper: hi, liquidity: "1", expectedTick: seen.tick, maxTickSlippage: 3, deadline: 1 }, rationale: "", mode: "replay" });
  for (const t of [real.tick, real.ema, real.navTick]) assert.ok(inside(t, [back.plan.tickLower, back.plan.tickUpper]), `real ${t} covered`);
  assert.equal(back.plan.expectedTick, real.tick);
});
