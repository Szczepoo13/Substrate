import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { computeReport, JsonLogSource, navTickExact, type Recording } from "@substrate/adherence";
import { ReactiveLogic, sortEvents, type ReactiveEvent } from "../src/reactive-logic.ts";
import { feeGrowthInside, feesOwed } from "../src/chain.ts";
import { validateRecording } from "../src/validate.ts";

const RATE = 1257536184241584765n; // fork NAV -> navTick -2292
const E = "0xe0";
const S = "0x5a";
const params = () => ({
  pools: new Map([
    [E, ["0xv1", "0xv2"]],
    [S, ["0xs1"]],
  ]),
  maxPublicRebaseNavBps: 5,
  yieldIsCurrency1: true,
  debounceBlocks: 10n,
  capPerDay: 10n ** 15n,
});
const swap = (tick: number, block: bigint, poolId = E, idx = 0): ReactiveEvent => ({ kind: "swap", block, idx, poolId, tick });

// ---------------------------------------------------------------- Reactive logic (mirrors Reactive.t.sol)

test("reactive: NAV relay remembers the rate the oracle will store (capped, monotonic)", () => {
  const r = new ReactiveLogic(params(), RATE, 1000n);
  const out = r.apply({ kind: "nav", block: 1n, idx: 0, rate: RATE + 1n, ts: 1000n + 86_400n });
  assert.deepEqual(out, [{ kind: "receiveRate", rate: RATE + 1n, ts: 1000n + 86_400n }], "the raw post is relayed");
  // same as SubstrateReactive: a repeated, older or broken post is neither tracked nor relayed
  assert.deepEqual(r.apply({ kind: "nav", block: 2n, idx: 0, rate: RATE + 1n, ts: 1000n + 86_400n }), [], "repeat ignored");
  assert.deepEqual(r.apply({ kind: "nav", block: 3n, idx: 0, rate: 0n, ts: 2000n + 86_400n }), [], "broken rate ignored");
  assert.equal(r.lastRateTs, 1000n + 86_400n, "clock unchanged");
  assert.equal(r.lastRate, RATE + 1n, "small growth accepted");
  // +3% a day later: capped at +0.1%, as SubstrateReactive.cappedRate / ReactiveNavOracle
  r.apply({ kind: "nav", block: 2n, idx: 0, rate: ((RATE + 1n) * 103n) / 100n, ts: 1000n + 2n * 86_400n });
  assert.equal(r.lastRate, ((RATE + 1n) * (10n ** 18n + 10n ** 15n)) / 10n ** 18n);
  // an older post changes nothing
  const before = r.lastRate;
  r.apply({ kind: "nav", block: 3n, idx: 0, rate: RATE / 2n, ts: 1000n });
  assert.equal(r.lastRate, before);
});

test("reactive: triggers only near NAV and debounces per vault", () => {
  const nav = navTickExact(RATE, true);
  assert.equal(nav, -2292);
  const r = new ReactiveLogic(params(), RATE, 0n);
  assert.equal(r.apply(swap(nav + 20, 100n)).length, 0, "far from NAV");
  assert.equal(r.apply(swap(nav + 5, 101n)).length, 2, "|d| = 5 triggers both vaults of the pool");
  assert.equal(r.apply(swap(nav, 105n)).length, 0, "inside debounce");
  assert.equal(r.apply(swap(nav, 111n)).length, 2, "after debounce");
  assert.equal(r.apply(swap(nav, 500n, "0xother")).length, 0, "other pool ignored");
  assert.equal(r.apply(swap(nav + 6, 600n)).length, 0, "|d| = 6 is too far");
});

test("reactive: BaseRebased resets the window; unknown vaults are ignored", () => {
  const nav = navTickExact(RATE, true);
  const r = new ReactiveLogic(params(), RATE, 0n);
  r.apply({ kind: "rebased", block: 600n, idx: 0, vault: "0xv1" });
  r.apply({ kind: "rebased", block: 600n, idx: 1, vault: "0xnotwatched" });
  const out = r.apply(swap(nav, 605n));
  assert.deepEqual(out, [{ kind: "trigger", vault: "0xv2" }], "v1 debounced by its rebase, v2 not");
  assert.equal(r.lastTrigger.has("0xnotwatched"), false);
});

test("reactive: events are processed in chain order", () => {
  const nav = navTickExact(RATE, true);
  const evs = sortEvents<ReactiveEvent>([
    { kind: "rebased", block: 110n, idx: 0, vault: "0xv1" },
    swap(nav, 100n),
  ]);
  assert.equal(evs[0].kind, "swap");
  const r = new ReactiveLogic(params(), RATE, 0n);
  const n = evs.flatMap((e) => r.apply(e)).length;
  assert.equal(n, 2, "the swap at 100 triggers before the rebase at 110 resets v1");
});

// ---------------------------------------------------------------- fee math (StateLibrary port)

test("fees: inside growth per side of the range, uint256 wrap-around", () => {
  const Q128 = 1n << 128n;
  const U = 1n << 256n;
  // in range: global - lower - upper
  assert.deepEqual(feeGrowthInside(0, -10, 10, 100n, 200n, 10n, 20n, 30n, 40n), [60n, 140n]);
  // below / above
  assert.deepEqual(feeGrowthInside(-20, -10, 10, 0n, 0n, 50n, 50n, 20n, 20n), [30n, 30n]);
  assert.deepEqual(feeGrowthInside(20, -10, 10, 0n, 0n, 20n, 20n, 50n, 50n), [30n, 30n]);
  // wrap-around: outside values larger than global
  const [w] = feeGrowthInside(0, -10, 10, 5n, 5n, 10n, 10n, 0n, 0n);
  assert.equal(w, U - 5n);
  // owed = L * (inside - last) / 2^128, also across a wrap
  assert.equal(feesOwed(10n ** 18n, 3n * Q128, 1n * Q128), 2n * 10n ** 18n);
  assert.equal(feesOwed(10n ** 18n, 1n * Q128, U - Q128), 2n * 10n ** 18n);
});

// ---------------------------------------------------------------- recordings

test("validateRecording flags broken recordings", () => {
  const bad = {
    version: 1,
    meta: { allocators: [] },
    frames: [
      { step: 0, blockNumber: "5", vaults: [] },
      { step: 1, blockNumber: "4", vaults: [] },
    ],
    logs: [{ blockNumber: "9" }],
    blocks: [],
    agent: [],
  } as unknown as Recording;
  const p = validateRecording(bad);
  assert.ok(p.some((x) => x.includes("missing timestamp")));
  assert.ok(p.some((x) => x.includes("out of order")));
});

const DEMO = new URL("../recordings/demo.json", import.meta.url).pathname;

test("the committed demo recording is replayable and its numbers are stable", { skip: !existsSync(DEMO) }, async () => {
  const rec = JSON.parse(readFileSync(DEMO, "utf8")) as Recording;
  assert.deepEqual(validateRecording(rec), []);
  const r = await computeReport(new JsonLogSource(rec), rec.meta, rec.frames);
  const manip = r.blocked.incidents.filter((i) => i.kind === "manipulation");
  assert.equal(manip.length, 2, "two attacks blocked: poisoned agent + sandwich");
  assert.deepEqual(manip.map((i) => i.reason).sort(), ["EXEC_DEVIATION", "INTRA_BLOCK"]);
  assert.ok(r.blocked.totalUsd > 0, "$ blocked is positive");
  const greedy = r.leaderboard.find((k) => k.label === "greedy MM")!;
  assert.equal(greedy.rejections.WIDTH, 1);
  assert.equal(greedy.rejections.RATIO, 1);
  // refused Reactive rebases are verdicts, but never scored against allocators
  const rebaseVerdicts = r.verdicts.filter((v) => v.action === "REBASE");
  assert.ok(rebaseVerdicts.length > 0, "the Reactive scene has rebases refused while the memory catches up");
  assert.ok(rebaseVerdicts.every((v) => !v.approved && v.mode === "ENFORCE"));
  const by = (l: string) => r.leaderboard.find((k) => k.label === l)!;
  assert.deepEqual(by("AI agent").rejections, { EXEC_DEVIATION: 1 }, "only the poisoned plan");
  assert.deepEqual(by("range bot").rejections, { INTRA_BLOCK: 1 }, "only the sandwich");
});
