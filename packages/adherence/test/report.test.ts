import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeAbiParameters, encodeEventTopics, type Abi, type Address, type Hex } from "viem";
import { mandateVaultAbi, substrateMandateHookAbi } from "@substrate/abi";
import { sqrtPriceAtTick, amountsForLiquidity, Q96 } from "../src/math.ts";
import { JsonLogSource, computeReport, type Recording, type Frame, type SerializedLog } from "../src/index.ts";

test("sqrtPriceAtTick matches TickMath", () => {
  assert.equal(sqrtPriceAtTick(0), Q96);
  assert.equal(sqrtPriceAtTick(1), 79232123823359799118286999568n);
  assert.equal(sqrtPriceAtTick(-1), 79224201403219477170569942574n);
  assert.equal(sqrtPriceAtTick(-887272), 4295128739n);
});

test("amounts: one-sided outside the range", () => {
  const sp = sqrtPriceAtTick(0);
  const [a0, a1] = amountsForLiquidity(sp, 10n ** 18n, 10, 20);
  assert.ok(a0 > 0n && a1 === 0n);
  const [b0, b1] = amountsForLiquidity(sp, 10n ** 18n, -20, -10);
  assert.ok(b0 === 0n && b1 > 0n);
});

const A = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as Address;
const H = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;

type EvAbi = { type: string; name?: string; inputs?: { name: string; type: string; indexed?: boolean }[] }[];

function log(address: Address, eventName: string, abi: Abi, args: Record<string, unknown>, block: number, tx: number, idx = 0): SerializedLog {
  const ev = (abi as unknown as EvAbi).find((e) => e.type === "event" && e.name === eventName)!;
  const topics = (encodeEventTopics as (x: unknown) => Hex[])({ abi, eventName, args });
  const nonIndexed = ev.inputs!.filter((i) => !i.indexed);
  const data = encodeAbiParameters(nonIndexed as never, nonIndexed.map((i) => args[i.name]) as never);
  return { address, topics, data, blockNumber: String(block), logIndex: idx, transactionHash: H(tx) };
}

test("computeReport: rejections, shadow would-reject, $ blocked", async () => {
  const eV = A(0xe1);
  const sV = A(0x51);
  const alloc = A(0xa1);
  const eHook = A(0xe0);
  const sHook = A(0x50);
  const meta = {
    chainId: 1,
    poolManager: A(0x44),
    factory: A(0xf),
    enforceHook: eHook,
    shadowHook: sHook,
    oracle: A(0x0c),
    usde: A(0x0e),
    susde: A(0x05),
    enforcePoolId: H(1),
    shadowPoolId: H(2),
    allocators: [{ address: alloc, label: "AI agent", enforceVault: eV, shadowVault: sV }],
    createdAt: "t",
    scenario: "unit",
  };
  const logs: SerializedLog[] = [
    log(eV, "PolicyViolationRejected", mandateVaultAbi, { reason: 2, tick: -2283, prevClose: -2283, ema: -2292, navTick: -2292, bandLo: -2302, bandHi: -2261, action: 0 }, 11, 1),
    log(sHook, "HookVerdict", substrateMandateHookAbi, { id: H(2), vault: sV, approved: false, reason: 2, tick: -2283, prevClose: -2283, ema: -2292, navTick: -2292 }, 11, 2, 0),
    log(sV, "ActiveSet", mandateVaultAbi, { L: -2310, U: -2270, liq: 10n ** 20n, tick: -2283, prevClose: -2283, ema: -2292, navTick: -2292 }, 11, 2, 1),
  ];
  const holdings = (vault: Address, value: bigint) => ({
    vault,
    token0: "0",
    token1: value.toString(),
    baseLiquidity: "0",
    activeLiquidity: "0",
    activeL: 0,
    activeU: 0,
    baseL: 0,
    baseU: 0,
    valueAtNav: value.toString(),
  });
  const ps = { tick: -2292, prevClose: -2292, ema: -2292, navTick: -2292, bandLo: -2302, bandHi: -2261, oracleFresh: true };
  const one = 10n ** 18n;
  const frames: Frame[] = [
    { step: 0, blockNumber: "10", timestamp: 1000, label: "start", enforce: ps, shadow: ps, navRate: one.toString(), vaults: [holdings(eV, 1000n * one), holdings(sV, 1000n * one)] },
    { step: 1, blockNumber: "12", timestamp: 1024, label: "end", enforce: ps, shadow: ps, navRate: one.toString(), vaults: [holdings(eV, 1000n * one), holdings(sV, 990n * one)] },
  ];
  const rec: Recording = { version: 1, meta, frames, logs, blocks: [{ number: "11", timestamp: 1012 }], agent: [] };
  const r = await computeReport(new JsonLogSource(rec), meta, frames);
  assert.equal(r.verdicts.length, 2);
  assert.equal(r.verdicts[0].approved, false);
  assert.equal(r.verdicts[0].reason, "EXEC_DEVIATION");
  assert.equal(r.verdicts[1].mode, "SHADOW");
  assert.equal(r.verdicts[1].approved, false, "shadow executed but would have rejected");
  assert.equal(r.leaderboard[0].rejections.EXEC_DEVIATION, 1);
  assert.equal(r.blocked.totalUsdWei, (10n * one).toString());
  assert.equal(r.blocked.incidents.length, 1);
  assert.equal(r.blocked.incidents[0].reason, "EXEC_DEVIATION");
  assert.equal(r.blocked.totalUsd, 10);
});

test("JsonLogSource filters by address and block", async () => {
  const s = new JsonLogSource({
    logs: [
      { address: A(1), topics: [], data: "0x", blockNumber: "5", logIndex: 0, transactionHash: H(1) },
      { address: A(2), topics: [], data: "0x", blockNumber: "9", logIndex: 0, transactionHash: H(2) },
    ],
    blocks: [],
  });
  assert.equal((await s.getLogs({ address: A(1) })).length, 1);
  assert.equal((await s.getLogs({ fromBlock: 6n })).length, 1);
});

test("pnl skips steps with capital flows (migration is not profit)", async () => {
  const v = A(0xe1);
  const sV = A(0x51);
  const one = 10n ** 18n;
  const meta = {
    chainId: 1,
    poolManager: A(0x44),
    factory: A(0xf),
    enforceHook: A(0xe0),
    shadowHook: A(0x50),
    oracle: A(0x0c),
    usde: A(0x0e),
    susde: A(0x0f),
    enforcePoolId: H(1),
    shadowPoolId: H(2),
    allocators: [{ address: A(0xa1), label: "bot", enforceVault: v, shadowVault: sV }],
    createdAt: "t",
    scenario: "unit",
  };
  const h = (usd: bigint) => ({
    vault: v,
    token0: usd.toString(),
    token1: "0",
    baseLiquidity: "0",
    activeLiquidity: "0",
    activeL: 0,
    activeU: 0,
    baseL: 0,
    baseU: 0,
    valueAtNav: "0",
  });
  const ps = { tick: 0, prevClose: 0, ema: 0, navTick: 0, bandLo: -10, bandHi: 30, oracleFresh: true };
  const fr = (b: number, usd: bigint): Frame => ({
    step: b,
    blockNumber: String(b),
    timestamp: b * 12,
    label: "",
    enforce: ps,
    shadow: ps,
    navRate: one.toString(),
    vaults: [h(usd)],
  });
  // +5 market, then +1000 migrated in (block 3), then +2 market
  const frames = [fr(1, 100n * one), fr(2, 105n * one), fr(3, 1105n * one), fr(4, 1107n * one)];
  const logs = [log(v, "MigrationReceived", mandateVaultAbi, { from: A(0x99) }, 3, 9)];
  const rec: Recording = { version: 1, meta, frames, logs, blocks: [{ number: "3", timestamp: 36 }], agent: [] };
  const r = await computeReport(new JsonLogSource(rec), meta, frames);
  assert.equal(r.leaderboard[0].pnl, (7n * one).toString());
});

test("a refused REBASE is a verdict but not a blocked incident", async () => {
  const eV = A(0xe1);
  const sV = A(0x51);
  const one = 10n ** 18n;
  const meta = {
    chainId: 1, poolManager: A(0x44), factory: A(0xf), enforceHook: A(0xe0), shadowHook: A(0x50), oracle: A(0x0c),
    usde: A(0x0e), susde: A(0x0f), enforcePoolId: H(1), shadowPoolId: H(2),
    allocators: [{ address: A(0xa1), label: "bot", enforceVault: eV, shadowVault: sV }], createdAt: "t", scenario: "unit",
  };
  const h = (v: Address, usd: bigint) => ({ vault: v, token0: usd.toString(), token1: "0", baseLiquidity: "0", activeLiquidity: "0", activeL: 0, activeU: 0, baseL: 0, baseU: 0, valueAtNav: "0" });
  const ps = { tick: 0, prevClose: 0, ema: 0, navTick: 0, bandLo: -10, bandHi: 30, oracleFresh: true };
  const fr = (b: number, e: bigint, s: bigint): Frame => ({ step: b, blockNumber: String(b), timestamp: b * 12, label: "", enforce: ps, shadow: ps, navRate: one.toString(), vaults: [h(eV, e), h(sV, s)] });
  const frames = [fr(1, 100n * one, 100n * one), fr(3, 100n * one, 50n * one)];
  const logs = [log(eV, "PolicyViolationRejected", mandateVaultAbi, { reason: 2, tick: 0, prevClose: 0, ema: 9, navTick: 0, bandLo: -10, bandHi: 30, action: 2 }, 2, 1)];
  const rec: Recording = { version: 1, meta, frames, logs, blocks: [{ number: "2", timestamp: 24 }], agent: [] };
  const r = await computeReport(new JsonLogSource(rec), meta, frames);
  assert.equal(r.verdicts.length, 1);
  assert.equal(r.verdicts[0].action, "REBASE");
  assert.equal(r.blocked.incidents.length, 0);
  assert.equal(r.blocked.totalUsd, 0);
});

test("navTickExact matches MandateLib on the fork NAV", async () => {
  const { navTickExact, isqrt } = await import("../src/math.ts");
  assert.equal(navTickExact(1257536184241584765n, true), -2292);
  assert.equal(navTickExact(10n ** 18n, true), 0);
  assert.equal(isqrt(10n ** 36n), 10n ** 18n);
  assert.equal(isqrt(99n), 9n);
  assert.ok(navTickExact(1257536184241584765n, false) === 2291);
});
