import { erc20Abi, type Account, type Address, type Hex } from "viem";
import { mandateVaultAbi, swapHelperAbi } from "@substrate/abi";
import { replayPlan, requestPlan, type AgentInput, type AgentResponse } from "@substrate/agent";
import type { Ctx } from "./env.ts";
import { accounts, setBalance } from "./env.ts";
import { approve, fundableLiquidity, mandate, maxActiveLiquidity, poolKeyOf, poolState, send, type PoolKeyT } from "./chain.ts";

export const DEPOSIT0 = 1_000_000n * 10n ** 18n; // USDe per vault
export const DEPOSIT1 = 800_000n * 10n ** 18n; // sUSDe per vault

export interface Allocator {
  label: string;
  account: Account;
  enforceVault: Address;
  shadowVault: Address;
}

export interface World {
  ctx: Ctx;
  eKey: PoolKeyT;
  sKey: PoolKeyT;
  allocators: Allocator[];
}

export interface PlanT {
  tickLower: number;
  tickUpper: number;
  liquidity: bigint;
  expectedTick: number;
  maxTickSlippage: number;
  deadline: bigint;
}

export async function buildWorld(ctx: Ctx): Promise<World> {
  const s = ctx.d.setup;
  const labels = ["range bot", "AI agent", "greedy MM"];
  const accs = [accounts.bot, accounts.agent, accounts.greedy];
  const allocators = labels.map((label, i) => ({
    label,
    account: accs[i],
    enforceVault: s.enforceVaults[i],
    shadowVault: s.shadowVaults[i],
  }));
  const eKey = await poolKeyOf(ctx, s.enforceVaults[0]);
  const sKey = await poolKeyOf(ctx, s.shadowVaults[0]);
  return { ctx, eKey, sKey, allocators };
}

/** Owner funds and seeds all six vaults (deposit + initial base); traders get inventory. */
export async function seed(w: World) {
  const { ctx } = w;
  const owner = accounts.owner;
  await setBalance(ctx, ctx.d.usde, owner.address, DEPOSIT0 * 10n);
  await setBalance(ctx, ctx.d.susde, owner.address, DEPOSIT1 * 10n);
  for (const a of w.allocators) {
    for (const v of [a.enforceVault, a.shadowVault]) {
      await approve(ctx, owner, ctx.d.usde, v);
      await approve(ctx, owner, ctx.d.susde, v);
      await send(ctx, owner, { address: v, abi: mandateVaultAbi, functionName: "deposit", args: [DEPOSIT0, DEPOSIT1] }, 1);
      await send(ctx, owner, { address: v, abi: mandateVaultAbi, functionName: "rebaseBase" }, 1);
      // extra idle so allocators can fund active ranges (and over-size them, to show the RATIO check)
      await send(ctx, owner, { address: v, abi: mandateVaultAbi, functionName: "deposit", args: [DEPOSIT0 / 5n, DEPOSIT1 / 5n] }, 1);
    }
  }
  for (const t of [accounts.arb, accounts.attacker]) {
    await setBalance(ctx, ctx.d.usde, t.address, 50_000_000n * 10n ** 18n);
    await setBalance(ctx, ctx.d.susde, t.address, 50_000_000n * 10n ** 18n);
    await approve(ctx, t, ctx.d.usde, ctx.d.swapHelper);
    await approve(ctx, t, ctx.d.susde, ctx.d.swapHelper);
  }
}

// ------------------------------------------------------------------ plans

/** A plan that contains tick, EMA and NAV +- margin with the given width (the "honest" plan). */
export async function containingPlan(ctx: Ctx, vault: Address, hook: Address, poolId: Hex, width: number, pct = 80n): Promise<PlanT> {
  const s = await poolState(ctx, hook, poolId);
  const m = await mandate(ctx, hook, poolId);
  const lo = Math.min(s.tick, s.ema, s.navTick) - m.activeMarginTicks;
  const hi = Math.max(s.tick, s.ema + 1, s.navTick) + m.activeMarginTicks;
  const need = hi - lo + 1;
  const wdt = Math.max(width, need);
  const tickLower = lo - Math.floor((wdt - need) / 2);
  const tickUpper = tickLower + wdt;
  const byRatio = await maxActiveLiquidity(ctx, vault, hook, poolId, tickLower, tickUpper, pct);
  const byTokens = await fundableLiquidity(ctx, vault, poolId, tickLower, tickUpper);
  const liquidity = byRatio < byTokens ? byRatio : byTokens;
  const b = await ctx.pub.getBlock();
  return { tickLower, tickUpper, liquidity, expectedTick: s.tick, maxTickSlippage: 3, deadline: b.timestamp + 3600n };
}

export async function agentInput(ctx: Ctx, step: number, vault: Address, hook: Address, poolId: Hex, news: string): Promise<AgentInput> {
  const s = await poolState(ctx, hook, poolId);
  const m = await mandate(ctx, hook, poolId);
  const b = await ctx.pub.getBlock();
  const maxLiq = await maxActiveLiquidity(ctx, vault, hook, poolId, s.tick - 20, s.tick + 20, 100n);
  return {
    step,
    blockNumber: b.number.toString(),
    timestamp: Number(b.timestamp),
    tick: s.tick,
    prevClose: s.prevClose,
    ema: s.ema,
    navTick: s.navTick,
    bandLo: s.bandLo,
    bandHi: s.bandHi,
    mandate: {
      minActiveWidth: m.minActiveWidth,
      maxActiveWidth: m.maxActiveWidth,
      activeMarginTicks: m.activeMarginTicks,
      maxActiveRatio: m.maxActiveRatio,
    },
    maxLiquidity: maxLiq.toString(),
    news,
  };
}

/** AI allocator: the agent server when AGENT_URL is set, otherwise deterministic replay fixtures. */
export async function askAgent(input: AgentInput): Promise<AgentResponse> {
  const url = process.env.AGENT_URL;
  if (url) {
    try {
      return await requestPlan(url, input, { timeoutMs: 60_000 });
    } catch (e) {
      console.warn(`agent server failed (${(e as Error).message}); using replay`);
    }
  }
  return replayPlan(input);
}

export function toPlan(r: AgentResponse): PlanT {
  return { ...r.plan, liquidity: BigInt(r.plan.liquidity), deadline: BigInt(r.plan.deadline) };
}

/** The agent sizes by value; the vault can only fund what it holds. Cap so a plan fails on policy, not balance. */
export async function capToFunds(ctx: Ctx, vault: Address, poolId: Hex, p: PlanT): Promise<PlanT> {
  const f = await fundableLiquidity(ctx, vault, poolId, p.tickLower, p.tickUpper);
  return { ...p, liquidity: p.liquidity < f ? p.liquidity : f };
}

export function setActiveReq(vault: Address, p: PlanT) {
  return { address: vault, abi: mandateVaultAbi, functionName: "setActive", args: [p] } as const;
}

export function pushReq(ctx: Ctx, key: PoolKeyT, tick: number) {
  return {
    address: ctx.d.swapHelper,
    abi: swapHelperAbi,
    functionName: "swapToTick",
    args: [key, tick, 50_000_000n * 10n ** 18n],
  } as const;
}

export function swapReq(ctx: Ctx, key: PoolKeyT, zeroForOne: boolean, amount: bigint) {
  return { address: ctx.d.swapHelper, abi: swapHelperAbi, functionName: "swap", args: [key, zeroForOne, amount, 0n] } as const;
}

export async function balanceOf(ctx: Ctx, token: Address, who: Address) {
  return ctx.pub.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [who] });
}
