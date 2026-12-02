/**
 * The playground's one experiment, call for call the same as `_play` in contracts/test/unit/Playground.t.sol
 * (where each preset's verdict is pinned): push both pools, let time pass, then the allocator proposes one range
 * to its protected vault and to the vault's unprotected twin.
 */
import { decodeEventLog, erc20Abi, type Abi, type Address, type Hex } from "viem";
import { mandateVaultAbi, substrateMandateHookAbi, swapHelperAbi } from "@substrate/abi";
import { liquidityForAmounts, sqrtPriceAtTick } from "@adh/math.ts";
import { REASONS } from "@adh/types.ts";
import type { Chain, World } from "./engine";

export type When = "same" | "next" | "10min" | "30min";
export type Range = "cover" | "chase";

export interface Setup {
  pushBps: number;
  when: When;
  range: Range;
}

export interface Snap {
  tick: number;
  prevClose: number;
  ema: number;
  navTick: number;
  bandLo: number;
  bandHi: number;
  oracleFresh: boolean;
}

/** a point of the price memory's path, for the animation (seconds since the push) */
export interface Sample {
  t: number;
  tick: number;
  ema: number;
}

export interface Result {
  approved: boolean;
  reason?: string;
  twinExecuted: boolean;
  plan: { tickLower: number; tickUpper: number };
  snap: Snap;
  path: Sample[];
  calls: number;
  gas: bigint;
  ms: number;
}

const HOOK = substrateMandateHookAbi as Abi;
const VAULT = mandateVaultAbi as Abi;
const SWAP = swapHelperAbi as Abi;
const MAX_IN = 10_000_000n * 10n ** 18n;

interface MandateView {
  activeMarginTicks: number;
  maxActiveRatio: number;
  minActiveWidth: number;
  maxActiveWidth: number;
}
export interface PlanT {
  tickLower: number;
  tickUpper: number;
  liquidity: bigint;
  expectedTick: number;
  maxTickSlippage: number;
  deadline: bigint;
}

function key(w: World, hook: Address) {
  return { currency0: w.currency0, currency1: w.currency1, fee: w.fee, tickSpacing: w.tickSpacing, hooks: hook };
}

export async function snapshot(c: Chain, w: World): Promise<Snap> {
  const s = await c.read<Record<string, number | boolean>>(w.enforceHook, HOOK, "snapshot", [w.enforcePoolId]);
  return {
    tick: Number(s.tick),
    prevClose: Number(s.prevClose),
    ema: Number(s.ema),
    navTick: Number(s.navTick),
    bandLo: Number(s.bandLo),
    bandHi: Number(s.bandHi),
    oracleFresh: Boolean(s.oracleFresh),
  };
}

/** a trade too small to move the tick: the first swap of a block is what feeds the price memory */
const keep = (c: Chain, w: World, hook: Address) => c.send(w.trader, w.swapper, SWAP, "swap", [key(w, hook), false, 10n ** 9n, 0n]);

/** 95% of the largest active liquidity the ratio allows against the vault's base (same as the fixture) */
export async function maxActiveLiq(c: Chain, w: World, l: number, u: number): Promise<bigint> {
  const [bLiq] = await c.read<readonly [bigint, bigint]>(w.enforceVault, VAULT, "positions");
  const bL = await c.read<number>(w.enforceVault, VAULT, "baseL");
  const bU = await c.read<number>(w.enforceVault, VAULT, "baseU");
  const baseVal = await c.read<bigint>(w.enforceHook, HOOK, "positionValue", [w.enforcePoolId, bLiq, bL, bU]);
  const unitVal = await c.read<bigint>(w.enforceHook, HOOK, "positionValue", [w.enforcePoolId, 10n ** 18n, l, u]);
  const m = await c.read<MandateView>(w.enforceHook, HOOK, "getMandate", [w.enforcePoolId]);
  return (((baseVal * 10n ** 18n) / unitVal / BigInt(m.maxActiveRatio)) * 95n) / 100n;
}

/** The most liquidity both vaults' idle tokens can pay for on this range right now. A wide base (a wide band) leaves
 *  less idle than the ratio allows, and a plan past it would fail on funds, not on the mandate. */
async function fundableLiq(c: Chain, w: World, tick: number, l: number, u: number): Promise<bigint> {
  let min: bigint | undefined;
  for (const v of [w.enforceVault, w.shadowVault]) {
    const [a0, a1] = [await c.read<bigint>(w.currency0, erc20Abi as Abi, "balanceOf", [v]), await c.read<bigint>(w.currency1, erc20Abi as Abi, "balanceOf", [v])];
    // the pool's price is somewhere inside this tick: take the tighter end
    for (const t of [tick, tick + 1]) {
      const x = liquidityForAmounts(sqrtPriceAtTick(t), l, u, a0, a1);
      if (min === undefined || x < min) min = x;
    }
  }
  return ((min ?? 0n) * 99n) / 100n;
}

async function planFor(c: Chain, w: World, range: Range): Promise<PlanT> {
  const s = await snapshot(c, w);
  let tickLower: number;
  let tickUpper: number;
  if (range === "chase") {
    tickLower = s.tick - 15;
    tickUpper = s.tick + 15;
  } else {
    const m = await c.read<MandateView>(w.enforceHook, HOOK, "getMandate", [w.enforcePoolId]);
    const lo = Math.min(s.tick, s.ema, s.navTick) - Number(m.activeMarginTicks);
    const hi = Math.max(s.tick, s.ema + 1, s.navTick) + Number(m.activeMarginTicks);
    const need = hi - lo + 1;
    // 40 wide, or as wide as it must be to cover all three; within the mandate's widths when it can be (the demo's
    // 30 to 60 leave this at max(40, need), as the Foundry test's _containingPlan)
    const width = Math.max(need, Math.min(40, Number(m.maxActiveWidth)), Number(m.minActiveWidth));
    tickLower = lo - Math.trunc((width - need) / 2);
    tickUpper = tickLower + width;
  }
  const byRatio = await maxActiveLiq(c, w, tickLower, tickUpper);
  const byFunds = await fundableLiq(c, w, s.tick, tickLower, tickUpper);
  return {
    tickLower,
    tickUpper,
    liquidity: byFunds < byRatio ? byFunds : byRatio,
    expectedTick: s.tick,
    maxTickSlippage: 50,
    deadline: c.time + 3600n,
  };
}

export function verdict(logs: { address: Address; topics: Hex[]; data: Hex }[], vault: Address): { applied: boolean; reason?: string } {
  let applied = false;
  let reason: string | undefined;
  for (const l of logs) {
    if (l.address.toLowerCase() !== vault.toLowerCase()) continue;
    try {
      const e = decodeEventLog({ abi: VAULT, data: l.data, topics: l.topics as [Hex, ...Hex[]] }) as unknown as { eventName: string; args: Record<string, unknown> };
      if (e.eventName === "ActiveSet") applied = true;
      if (e.eventName === "PolicyViolationRejected") reason = REASONS[Number(e.args.reason)];
    } catch {
      // another event
    }
  }
  return { applied, reason };
}

/** The market part of the experiment: push both pools (or just trade), then let `when` pass with a trade a minute. */
export async function prepare(c: Chain, w: World, s: Pick<Setup, "pushBps" | "when">, sample: () => Promise<void> = async () => {}): Promise<void> {
  const s0 = await snapshot(c, w);
  const target = s0.navTick + s.pushBps; // USDe is currency0 here: a higher tick = sUSDe cheaper than NAV
  c.advance();
  if (s.pushBps !== 0) {
    await c.send(w.trader, w.swapper, SWAP, "swapToTick", [key(w, w.enforceHook), target, MAX_IN]);
    await c.send(w.trader, w.swapper, SWAP, "swapToTick", [key(w, w.shadowHook), target, MAX_IN]);
  } else {
    await keep(c, w, w.enforceHook);
    await keep(c, w, w.shadowHook);
  }
  await sample();
  if (s.when === "next") {
    c.advance();
  } else if (s.when === "10min" || s.when === "30min") {
    const mins = s.when === "10min" ? 10 : 30;
    for (let i = 0; i < mins; i++) {
      c.advance(5, 60);
      await keep(c, w, w.enforceHook);
      await keep(c, w, w.shadowHook);
      await sample();
    }
  }
}

/** The allocator sends one plan to its protected vault and to the twin: what each did with it. */
export async function submit(c: Chain, w: World, plan: PlanT): Promise<{ approved: boolean; reason?: string; twinExecuted: boolean }> {
  const e = verdict((await c.send(w.allocator, w.enforceVault, VAULT, "setActive", [plan])).logs, w.enforceVault);
  const t = verdict((await c.send(w.allocator, w.shadowVault, VAULT, "setActive", [plan])).logs, w.shadowVault);
  return { approved: e.applied, reason: e.reason, twinExecuted: t.applied };
}

/** `onStep` lets the page animate the price memory while time passes */
export async function play(c: Chain, w: World, s: Setup, onStep?: (p: Sample) => void | Promise<void>): Promise<Result> {
  const t0 = performance.now();
  const calls0 = c.calls;
  const gas0 = c.gas;
  const start = c.time;
  const path: Sample[] = [];
  const sample = async () => {
    const x = await snapshot(c, w);
    const p = { t: Number(c.time - start), tick: x.tick - x.navTick, ema: x.ema - x.navTick };
    path.push(p);
    await onStep?.(p); // the page paints here (the EVM is CPU-bound; this is where it yields)
  };
  await sample();
  await prepare(c, w, s, sample);

  const plan = await planFor(c, w, s.range);
  const r = await submit(c, w, plan);
  return {
    ...r,
    plan: { tickLower: plan.tickLower, tickUpper: plan.tickUpper },
    snap: await snapshot(c, w),
    path,
    calls: c.calls - calls0,
    gas: c.gas - gas0,
    ms: performance.now() - t0,
  };
}
