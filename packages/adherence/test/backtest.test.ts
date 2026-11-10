import { test } from "node:test";
import assert from "node:assert/strict";
import { DEMO_MANDATE, band, emaStep, navTick, runBacktest } from "../src/backtest-engine.ts";

const Q = 2 ** 32;

test("navTick matches the fork (NAV 1.257536 -> -2292)", () => {
  assert.equal(navTick(1.257536184241584765, true), -2292);
  assert.ok(navTick(1.2575, false) > 0);
});

test("band sides follow orientation", () => {
  const b = band(1.2575, DEMO_MANDATE);
  assert.equal(b.nav - b.lo, 10);
  assert.equal(b.hi - b.nav, 31);
});

test("emaStep: dt = tau is halfway, dt = 0 is unchanged", () => {
  const m = { ...DEMO_MANDATE, maxMovePerSecQ: 2 ** 40 };
  assert.equal(emaStep(0, 100, 600, m), 50 * Q);
  assert.equal(emaStep(7 * Q, 100, 0, m), 7 * Q);
});

test("calm market at NAV is never blocked", () => {
  const nav = 1.2575;
  const t = navTick(nav, true);
  const ticks = Array.from({ length: 500 }, (_, i) => ({ t: i * 12, tick: t + (i % 3) - 1 }));
  const r = runBacktest(ticks, [{ t: 0, rate: nav }]);
  assert.equal(r.blockedPct, 0);
  assert.equal(r.episodes, 0);
});

test("a push is blocked until the memory catches up; a depeg below the band stays blocked", () => {
  const nav = 1.2575;
  const t = navTick(nav, true);
  const ticks = [
    { t: 0, tick: t },
    { t: 600, tick: t },
    { t: 612, tick: t + 20 }, // push, held
    { t: 3600, tick: t + 20 },
    { t: 3612, tick: t + 60 }, // out of band (discount 60 bps)
    { t: 7200, tick: t + 60 },
  ];
  const r = runBacktest(ticks, [{ t: 0, rate: nav }], DEMO_MANDATE, 12);
  assert.ok(r.byReason.EXEC_DEVIATION > 0, "push blocked by price memory for a while");
  assert.ok(r.byReason.OUT_OF_BAND > 0, "depeg blocked as out of band");
  assert.ok(r.outOfBandPct > 40 && r.outOfBandPct < 60);
  assert.ok(r.episodes >= 1);
});
