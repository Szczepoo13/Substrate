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
    log(eV, "PolicyViolationRejected", mandateVaultAbi, { reason: 2, tick: -2283, prevClose: -2283, ema: -2292, navTick: -2292, bandLo: -2302, bandHi: -2261 }, 11, 1),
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
  assert.equal(r.blocked.totalToken1Wei, (10n * one).toString());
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
