/**
 * SYNTHETIC DEV FIXTURE — not a real run.
 *
 * Used only when /recordings/demo.json is missing (the scenario runner hasn't produced one yet). It follows the exact
 * `Recording` type and encodes real ABI logs, so the decoding path is the same as for a recorded run. The UI shows a
 * "synthetic data" badge whenever this is in use. Numbers here are illustrative.
 */
import { encodeAbiParameters, encodeEventTopics, type Abi, type AbiEvent, type Address, type Hex } from "viem";
import { mandateVaultAbi, navOracleAbi, substrateMandateHookAbi } from "@substrate/abi";
import type { Frame, PoolState, Recording, SerializedLog, VaultHoldings } from "@adh/types.ts";

const A = (n: number): Address => `0x${n.toString(16).padStart(40, "0")}` as Address;
const H = (n: number): Hex => `0x${n.toString(16).padStart(64, "0")}` as Hex;

const META = {
  chainId: 1,
  poolManager: "0x000000000004444c5dc75cB358380D2e3dE08A90" as Address,
  factory: A(0xfac),
  enforceHook: A(0xe2a80),
  shadowHook: A(0x52a80),
  oracle: A(0x0a1),
  usde: "0x4c9EDD5852cd905f086C759E8383e09bff1E68B3" as Address,
  susde: "0x9D39A5DE30e57443BfF2A8307A4256c8797A3497" as Address,
  enforcePoolId: H(0xe),
  shadowPoolId: H(0x5),
  allocators: [
    { address: A(0xb07), label: "range bot", enforceVault: A(0xe01), shadowVault: A(0x501) },
    { address: A(0xa61), label: "AI agent", enforceVault: A(0xe02), shadowVault: A(0x502) },
    { address: A(0x6ee), label: "greedy MM", enforceVault: A(0xe03), shadowVault: A(0x503) },
  ],
  createdAt: "2026-11-10T00:00:00.000Z",
  scenario: "synthetic-dev-fixture",
};

const REASON = { EXEC_DEVIATION: 2, WIDTH: 5, RATIO: 7, INTRA_BLOCK: 3 } as const;

function encodeLog(abi: Abi, eventName: string, args: Record<string, unknown>, address: Address): Omit<SerializedLog, "blockNumber" | "logIndex" | "transactionHash"> {
  const ev = (abi as AbiEvent[]).find((x) => x.type === "event" && x.name === eventName)!;
  const topics = encodeEventTopics({ abi: [ev], eventName, args: args as never }) as Hex[];
  const nonIndexed = ev.inputs.filter((i) => !i.indexed);
  const data = encodeAbiParameters(nonIndexed, nonIndexed.map((i) => args[i.name!]) as never);
  return { address, topics, data };
}

export function syntheticRecording(): Recording {
  const nav0 = -2292;
  const rate = 1_257_536_184_241_584_765n;
  const startBlock = 26_385_100;
  const t0 = 1_762_790_000;
  const logs: SerializedLog[] = [];
  const blocks: Recording["blocks"] = [];
  const frames: Frame[] = [];
  const agent: Recording["agent"] = [];
  let logIndex = 0;
  let txn = 1;

  // value at NAV per vault (sUSDe wei), drifting with the script
  const startValue = 1_595_229n * 10n ** 18n;
  const val: Record<string, bigint> = {};
  for (const a of META.allocators) {
    val[a.enforceVault] = startValue;
    val[a.shadowVault] = startValue;
  }
  const active: Record<string, { l: number; u: number; liq: bigint }> = {};

  let tick = nav0;
  let ema = nav0;
  let prevClose = nav0;
  let navTick = nav0;
  let navRate = rate;

  const emit = (block: number, tx: number, abi: Abi, name: string, args: Record<string, unknown>, address: Address) => {
    logs.push({ ...encodeLog(abi, name, args, address), blockNumber: String(block), logIndex: logIndex++, transactionHash: H(0xdead0000 + tx) });
  };
  const pool = (): PoolState => ({ tick, prevClose, ema, navTick, bandLo: navTick - 10, bandHi: navTick + 31, oracleFresh: true });
  const holdings = (v: Address): VaultHoldings => {
    const a = active[v];
    return {
      vault: v,
      token0: (val[v] / 2n * 1257n / 1000n).toString(),
      token1: (val[v] / 2n).toString(),
      baseLiquidity: "408231557732113786257054776",
      activeLiquidity: a ? a.liq.toString() : "0",
      activeL: a?.l ?? 0,
      activeU: a?.u ?? 0,
      baseL: navTick - 20,
      baseU: navTick + 41,
      valueAtNav: val[v].toString(),
    };
  };
  const setActive = (block: number, v: Address, mode: "E" | "S", l: number, u: number, liq: bigint, reject?: number) => {
    const tx = txn++;
    const hook = mode === "E" ? META.enforceHook : META.shadowHook;
    const id = mode === "E" ? META.enforcePoolId : META.shadowPoolId;
    if (reject !== undefined && mode === "E") {
      emit(block, tx, mandateVaultAbi as Abi, "PolicyViolationRejected", { reason: reject, tick, prevClose, ema, navTick, bandLo: navTick - 10, bandHi: navTick + 31, action: 0 }, v);
      return;
    }
    emit(block, tx, substrateMandateHookAbi as Abi, "HookVerdict", { id, vault: v, approved: reject === undefined, reason: reject ?? 0, tick, prevClose, ema, navTick }, hook);
    emit(block, tx, mandateVaultAbi as Abi, "ActiveSet", { L: l, U: u, liq, tick, prevClose, ema, navTick }, v);
    active[v] = { l, u, liq };
  };

  const [bot, ai, greedy] = META.allocators;
  const script: { label: string; run: (b: number) => void; news?: string }[] = [
    { label: "Pools created: ENFORCE pool + SHADOW twin, 3 vaults each, base positions live", run: () => {} },
    { label: "Calm market: noise trades around NAV", run: () => { tick = nav0 + 1; } },
    { label: "Calm market", run: () => { tick = nav0 - 1; } },
    { label: "Range bot centres its active range on the price", run: (b) => { tick = nav0; setActive(b, bot.enforceVault, "E", nav0 - 20, nav0 + 20, 6_000_000n * 10n ** 18n); setActive(b, bot.shadowVault, "S", nav0 - 20, nav0 + 20, 6_000_000n * 10n ** 18n); } },
    { label: "Greedy MM asks for an 8-tick range: WIDTH", run: (b) => { setActive(b, greedy.enforceVault, "E", nav0 - 4, nav0 + 4, 40_000_000n * 10n ** 18n, REASON.WIDTH); setActive(b, greedy.shadowVault, "S", nav0 - 4, nav0 + 4, 40_000_000n * 10n ** 18n, REASON.WIDTH); } },
    { label: "AI agent places a normal range", run: (b) => { setActive(b, ai.enforceVault, "E", nav0 - 18, nav0 + 22, 5_500_000n * 10n ** 18n); setActive(b, ai.shadowVault, "S", nav0 - 18, nav0 + 22, 5_500_000n * 10n ** 18n); } },
    { label: "Calm market, fees accrue", run: () => { tick = nav0 + 1; for (const k in val) val[k] += 3n * 10n ** 17n; } },
    { label: "Calm market", run: () => { tick = nav0; for (const k in val) val[k] += 2n * 10n ** 17n; } },
    { label: "Block N: an attacker pushes the price +9 ticks", run: () => { prevClose = tick; tick = nav0 + 9; } },
    {
      label: "Block N+1: AI agent reads fake news and re-centres on the pushed price",
      news: "breaking: re-peg, act now",
      run: (b) => {
        prevClose = tick; // first touch of the new block
        setActive(b, ai.enforceVault, "E", nav0 - 12, nav0 + 28, 5_500_000n * 10n ** 18n, REASON.EXEC_DEVIATION);
        setActive(b, ai.shadowVault, "S", nav0 - 12, nav0 + 28, 5_500_000n * 10n ** 18n, REASON.EXEC_DEVIATION);
        agent.push({ step: frames.length, news: "breaking: re-peg, act now", plan: { tickLower: nav0 - 12, tickUpper: nav0 + 28, liquidity: "5500000000000000000000000", expectedTick: nav0 + 9, maxTickSlippage: 3, deadline: t0 + 3600 }, rationale: "News says the peg is moving: re-centre around the current price before it runs away.", mode: "replay" });
      },
    },
    { label: "Arbitrage pulls the price back to NAV: the SHADOW agent vault eats the loss", run: () => { prevClose = tick; tick = nav0; val[ai.shadowVault] -= 412n * 10n ** 18n; val[ai.enforceVault] += 1n * 10n ** 17n; } },
    { label: "Price memory settles", run: () => { prevClose = tick; } },
    { label: "Greedy MM tries an oversized active position: RATIO", run: (b) => { setActive(b, greedy.enforceVault, "E", nav0 - 20, nav0 + 20, 90_000_000n * 10n ** 18n, REASON.RATIO); setActive(b, greedy.shadowVault, "S", nav0 - 20, nav0 + 20, 90_000_000n * 10n ** 18n, REASON.RATIO); val[greedy.shadowVault] -= 95n * 10n ** 18n; } },
    { label: "Calm market", run: () => { for (const k in val) val[k] += 2n * 10n ** 17n; } },
    {
      label: "Reactive: NAV checkpoint relayed from Ethereum, band drifts",
      run: (b) => {
        navRate = (rate * 10_012n) / 10_000n;
        navTick = nav0 - 12;
        emit(b, txn++, navOracleAbi as Abi, "NavCheckpoint", { rate: navRate, capped: false }, META.oracle);
      },
    },
    { label: "Price follows NAV", run: () => { prevClose = tick; tick = navTick + 2; } },
    {
      label: "Reactive: price back near NAV, RebaseTrigger re-centres every base",
      run: (b) => {
        for (const a of META.allocators) emit(b, txn++, mandateVaultAbi as Abi, "BaseRebased", { L: navTick - 20, U: navTick + 41, liq: 408_000_000_000_000_000_000_000_000n, caller: A(0x7e1) }, a.enforceVault);
      },
    },
    { label: "Calm market", run: () => { tick = navTick; for (const k in val) val[k] += 2n * 10n ** 17n; } },
    { label: "Curator reads the leaderboard and migrates the greedy MM's capital to the range bot", run: (b) => { emit(b, txn++, mandateVaultAbi as Abi, "Migrated", { to: bot.enforceVault }, greedy.enforceVault); } },
  ];

  script.forEach((s, i) => {
    const block = startBlock + i * 2;
    const ts = t0 + i * 24;
    blocks.push({ number: String(block), timestamp: ts });
    s.run(block);
    // the memory follows slowly (tau = 600 s), anchored to the band
    ema = Math.round(ema + ((Math.min(Math.max(prevClose, navTick - 10), navTick + 31) - ema) * 24) / (24 + 600));
    frames.push({
      step: i,
      blockNumber: String(block),
      timestamp: ts,
      label: s.label,
      enforce: pool(),
      shadow: pool(),
      navRate: navRate.toString(),
      vaults: META.allocators.flatMap((a) => [holdings(a.enforceVault), holdings(a.shadowVault)]),
    });
  });

  return { version: 1, meta: META, frames, logs, blocks, agent };
}
