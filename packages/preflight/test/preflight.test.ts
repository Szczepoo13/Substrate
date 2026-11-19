import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeEventTopics, encodeAbiParameters, type Abi, type Address, type Hex } from "viem";
import { mandateVaultAbi } from "@substrate/abi";
import { parseUnits, suggestRange, verdictFromLogs, type MandateRules } from "../src/index.ts";

const VAULT: Address = "0x00000000000000000000000000000000000000a1";
const abi = mandateVaultAbi as Abi;

function rejected(reason: number): { address: Address; topics: Hex[]; data: Hex } {
  const topics = encodeEventTopics({ abi, eventName: "PolicyViolationRejected" } as never) as Hex[];
  const data = encodeAbiParameters(
    [{ type: "uint8" }, { type: "int24" }, { type: "int24" }, { type: "int24" }, { type: "int24" }, { type: "int24" }, { type: "int24" }, { type: "uint8" }],
    [reason, 2263, 2263, 2290, 2291, 2261, 2302, 0],
  );
  return { address: VAULT, topics, data };
}

test("a refusal decodes to the rule, a plain sentence and what the hook saw", () => {
  const v = verdictFromLogs(VAULT, [rejected(2)], 123n);
  assert.equal(v.wouldApply, false);
  assert.equal(v.reason, "EXEC_DEVIATION");
  assert.match(v.explanation, /pushed away from where it has been trading/);
  assert.deepEqual(v.seen, { tick: 2263, prevClose: 2263, ema: 2290, navTick: 2291 });
  assert.equal(v.gasUsed, 123n);
});

test("another vault's events are ignored; no event means the hook never decided", () => {
  const other = { ...rejected(1), address: "0x00000000000000000000000000000000000000b2" as Address };
  const v = verdictFromLogs(VAULT, [other]);
  assert.equal(v.wouldApply, false);
  assert.equal(v.reason, undefined);
  assert.match(v.explanation, /did not reach the hook/);
});


const M: MandateRules = { minActiveWidth: 30, maxActiveWidth: 60, activeMarginTicks: 5, maxActiveRatio: 12, activeCooldownSec: 14400, maxExecDeviationBps: 5, maxIntraBlockBps: 10 };
const state = (tick: number, ema: number, nav: number) => ({ tick, prevClose: tick, ema, navTick: nav, bandLo: nav - 10, bandHi: nav + 31, oracleFresh: true });

test("suggestRange covers price, memory and NAV with the margin, within the width limits", () => {
  for (const [t, e, n] of [[2291, 2290, 2291], [2263, 2290, 2291], [2301, 2291, 2301]] as const) {
    const r = suggestRange(state(t, e, n), M)!;
    const w = r.tickUpper - r.tickLower;
    assert.ok(w >= M.minActiveWidth && w <= M.maxActiveWidth, `width ${w}`);
    assert.ok(r.tickLower <= Math.min(t, e, n) - 5 && r.tickUpper > Math.max(t, e + 1, n) + 5, `[${r.tickLower}, ${r.tickUpper}) covers`);
  }
});

test("suggestRange says no when the three are too far apart for any allowed width", () => {
  assert.equal(suggestRange(state(2240, 2290, 2291), M), undefined);
});

test("parseUnits takes scientific notation and refuses fractions or negatives", () => {
  assert.equal(parseUnits("1e18"), 10n ** 18n);
  assert.equal(parseUnits("2.5e17"), 25n * 10n ** 16n);
  assert.equal(parseUnits("123"), 123n);
  assert.throws(() => parseUnits("-5"));
  assert.throws(() => parseUnits("1.5"));
});
