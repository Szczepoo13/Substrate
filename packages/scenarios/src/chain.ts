import { erc20Abi, maxUint256, type Account, type Address, type Hex } from "viem";
import { mandateVaultAbi, substrateMandateHookAbi, swapHelperAbi, navOracleAbi } from "@substrate/abi";
import type { PoolState, VaultHoldings } from "@substrate/adherence";
import { amountsForLiquidity, sqrtPriceAtTick } from "@substrate/adherence";
import type { Ctx } from "./env.ts";

export const BLOCK_TIME = 12;

/** Mines the next block `secs` after the latest one and returns its number. */
export async function mine(ctx: Ctx, secs = BLOCK_TIME): Promise<bigint> {
  const b = await ctx.pub.getBlock();
  await ctx.test.setNextBlockTimestamp({ timestamp: b.timestamp + BigInt(secs) });
  await ctx.test.mine({ blocks: 1 });
  return b.number + 1n;
}

/** Sends a tx in its own block, `secs` after the previous block; waits for the receipt. */
export async function send(
  ctx: Ctx,
  account: Account,
  req: { address: Address; abi: readonly unknown[]; functionName: string; args?: readonly unknown[] },
  secs = BLOCK_TIME,
) {
  const b = await ctx.pub.getBlock();
  await ctx.test.setNextBlockTimestamp({ timestamp: b.timestamp + BigInt(secs) });
  const hash = await ctx.wallet(account).writeContract({ ...(req as never), account, chain: ctx.pub.chain } as never);
  const r = await ctx.pub.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`tx reverted: ${req.functionName} ${hash}`);
  return r;
}

/** Several txs in ONE block (automine off, then a single evm_mine). */
export async function sameBlock(ctx: Ctx, txs: { account: Account; req: Parameters<typeof send>[2]; gas?: bigint }[], secs = BLOCK_TIME) {
  await ctx.test.setAutomine(false);
  const hashes: Hex[] = [];
  try {
    for (const t of txs) {
      const nonce = await ctx.pub.getTransactionCount({ address: t.account.address, blockTag: "pending" });
      hashes.push(
        await ctx.wallet(t.account).writeContract({
          ...(t.req as never),
          account: t.account,
          chain: ctx.pub.chain,
          nonce,
          gas: t.gas ?? 3_000_000n,
        } as never),
      );
    }
    const b = await ctx.pub.getBlock();
    await ctx.test.setNextBlockTimestamp({ timestamp: b.timestamp + BigInt(secs) });
    await ctx.test.mine({ blocks: 1 });
  } finally {
    await ctx.test.setAutomine(true);
  }
  const receipts = [];
  for (const h of hashes) receipts.push(await ctx.pub.waitForTransactionReceipt({ hash: h }));
  return receipts;
}

export async function approve(ctx: Ctx, account: Account, token: Address, spender: Address) {
  await send(ctx, account, { address: token, abi: erc20Abi, functionName: "approve", args: [spender, maxUint256] }, 1);
}

export async function poolState(ctx: Ctx, hook: Address, poolId: Hex): Promise<PoolState> {
  const s = (await ctx.pub.readContract({ address: hook, abi: substrateMandateHookAbi, functionName: "snapshot", args: [poolId] })) as {
    tick: number;
    prevClose: number;
    ema: number;
    navTick: number;
    bandLo: number;
    bandHi: number;
    oracleFresh: boolean;
  };
  return { ...s };
}

export async function navRate(ctx: Ctx): Promise<bigint> {
  return (await ctx.pub.readContract({ address: ctx.d.oracle, abi: navOracleAbi, functionName: "rate" })) as bigint;
}

export async function mandate(ctx: Ctx, hook: Address, poolId: Hex) {
  return (await ctx.pub.readContract({ address: hook, abi: substrateMandateHookAbi, functionName: "getMandate", args: [poolId] })) as {
    minActiveWidth: number;
    maxActiveWidth: number;
    activeMarginTicks: number;
    maxActiveRatio: number;
    activeCooldown: number;
    maxExecDeviationBps: number;
    maxIntraBlockBps: number;
  };
}

/** Vault holdings read on chain: idle balances + both positions at the current pool price, valued at NAV. */
export async function holdings(ctx: Ctx, vault: Address, poolTick: number, nav: bigint): Promise<VaultHoldings> {
  const read = (functionName: string) =>
    ctx.pub.readContract({ address: vault, abi: mandateVaultAbi, functionName: functionName as never }) as Promise<never>;
  const [[bLiq, aLiq], baseL, baseU, activeL, activeU] = (await Promise.all([
    read("positions"),
    read("baseL"),
    read("baseU"),
    read("activeL"),
    read("activeU"),
  ])) as [[bigint, bigint], number, number, number, number];
  const [i0, i1] = await Promise.all([
    ctx.pub.readContract({ address: ctx.d.usde, abi: erc20Abi, functionName: "balanceOf", args: [vault] }),
    ctx.pub.readContract({ address: ctx.d.susde, abi: erc20Abi, functionName: "balanceOf", args: [vault] }),
  ]);
  const sp = sqrtPriceAtTick(poolTick);
  const [b0, b1] = amountsForLiquidity(sp, bLiq, baseL, baseU);
  const [a0, a1] = amountsForLiquidity(sp, aLiq, activeL, activeU);
  const t0 = i0 + b0 + a0;
  const t1 = i1 + b1 + a1;
  // USDe -> sUSDe at NAV: 1 sUSDe = nav/1e18 USDe
  const valueAtNav = t1 + (t0 * 10n ** 18n) / nav;
  return {
    vault,
    token0: t0.toString(),
    token1: t1.toString(),
    baseLiquidity: bLiq.toString(),
    activeLiquidity: aLiq.toString(),
    activeL,
    activeU,
    baseL,
    baseU,
    valueAtNav: valueAtNav.toString(),
  };
}

/** Largest active liquidity the ratio allows against the vault's current base (times pct/100). */
export async function maxActiveLiquidity(ctx: Ctx, vault: Address, hook: Address, poolId: Hex, l: number, u: number, pct = 100n) {
  const [bLiq] = (await ctx.pub.readContract({ address: vault, abi: mandateVaultAbi, functionName: "positions" })) as [bigint, bigint];
  const baseL = (await ctx.pub.readContract({ address: vault, abi: mandateVaultAbi, functionName: "baseL" })) as number;
  const baseU = (await ctx.pub.readContract({ address: vault, abi: mandateVaultAbi, functionName: "baseU" })) as number;
  const pv = (liq: bigint, a: number, b: number) =>
    ctx.pub.readContract({ address: hook, abi: substrateMandateHookAbi, functionName: "positionValue", args: [poolId, liq, a, b] }) as Promise<bigint>;
  const baseVal = await pv(bLiq, baseL, baseU);
  const unit = await pv(10n ** 18n, l, u);
  const m = await mandate(ctx, hook, poolId);
  if (unit === 0n) return 0n;
  return (((baseVal * 10n ** 18n) / unit / BigInt(m.maxActiveRatio)) * pct) / 100n;
}

export async function swapToTick(ctx: Ctx, account: Account, poolKey: PoolKeyT, tick: number) {
  return send(ctx, account, {
    address: ctx.d.swapHelper,
    abi: swapHelperAbi,
    functionName: "swapToTick",
    args: [poolKey, tick, 50_000_000n * 10n ** 18n],
  });
}

export interface PoolKeyT {
  currency0: Address;
  currency1: Address;
  fee: number;
  tickSpacing: number;
  hooks: Address;
}

export async function poolKeyOf(ctx: Ctx, vault: Address): Promise<PoolKeyT> {
  return (await ctx.pub.readContract({ address: vault, abi: mandateVaultAbi, functionName: "poolKey" })) as PoolKeyT;
}
