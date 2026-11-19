import { test } from "node:test";
import assert from "node:assert/strict";
import type { Verdict } from "@adh/report-types.ts";
import { explain, plainCheck } from "../src/lib/explain.ts";
import { DEMO_MANDATE } from "../src/lib/constants.ts";

const base: Verdict = {
  blockNumber: "1",
  timestamp: 0,
  txHash: "0x01",
  vault: "0x0000000000000000000000000000000000000001",
  allocatorLabel: "AI agent",
  mode: "ENFORCE",
  approved: false,
  tick: 28,
  prevClose: 28,
  ema: 0,
  navTick: 0,
  bandLo: -10,
  bandHi: 31,
};

test("EXEC_DEVIATION: the failing comparison with its operands", () => {
  const out = explain({ ...base, reason: "EXEC_DEVIATION" }, DEMO_MANDATE);
  assert.equal(out.length, 1);
  assert.equal(out[0].ok, false);
  assert.match(out[0].line, /\|28 − 0\| ≈ 28 bps > 5/);
});

test("the hook's verdict wins over a recomputation from floored ticks", () => {
  // |tick - prevClose| = 0 would pass, but the hook said INTRA_BLOCK (it compares fractional values)
  const out = explain({ ...base, tick: 0, prevClose: 0, reason: "INTRA_BLOCK" }, DEMO_MANDATE);
  assert.equal(out[0].ok, false);
});

test("approved: every check shown, every check passed", () => {
  const out = explain(
    { ...base, approved: true, tick: 0, prevClose: 0, ema: 0, range: { tickLower: -20, tickUpper: 20, liquidity: "1" } },
    DEMO_MANDATE,
  );
  assert.equal(out.length, 4);
  assert.ok(out.every((x) => x.ok));
  assert.match(out[3].line, /range \[-20, 20\) covers \[-5, 6\]/);
});

test("the visible verdict line is plain words with the numbers that decided it", () => {
  assert.equal(plainCheck({ ...base, reason: "EXEC_DEVIATION" }, DEMO_MANDATE), "price vs its recent memory: 28 bps apart (limit 5)");
  assert.equal(plainCheck({ ...base, tick: 28, prevClose: 0, reason: "INTRA_BLOCK" }, DEMO_MANDATE), "the price moved 28 bps inside this block (limit 10)");
  assert.equal(plainCheck({ ...base, approved: true }, DEMO_MANDATE), "every check passed");
  // refused with the floored EMA exactly at the limit (the fractional one was over it)
  assert.equal(plainCheck({ ...base, prevClose: 5, ema: 0, reason: "EXEC_DEVIATION" }, DEMO_MANDATE), "price vs its recent memory: more than 5 bps apart (limit 5)");
});
