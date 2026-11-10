import { erc20Abi, maxUint256, numberToHex, type Account, type Address, type Hex } from "viem";
import { mandateVaultAbi, substrateMandateHookAbi, swapHelperAbi, navOracleAbi } from "@substrate/abi";
import type { PoolState, VaultHoldings } from "@substrate/adherence";
import { amountsForLiquidity, liquidityForAmounts, poolStateSlot, readPendingFees } from "@substrate/adherence";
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
  const hash = await ctx.wallet(account).writeContract({ ...(req as object), account, chain: ctx.pub.chain } as never);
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
          ...(t.req as object),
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
  // a soft reject is a SUCCESSFUL tx; a revert here means the scenario itself is broken
  receipts.forEach((r, i) => {
    if (r.status !== "success") throw new Error(`same-block tx ${i} reverted: ${r.transactionHash}`);
  });
  return receipts;
}

/**
 * Largest liquidity the vault can actually fund for [l, u) at the current price: idle tokens plus what removing its
 * current active position frees up (times pct/100). Plans are capped by this so they fail on POLICY, not on balance.
 */
export async function fundableLiquidity(ctx: Ctx, vault: Address, poolId: Hex, l: number, u: number, pct = 95n) {
  const [, aLiq] = (await ctx.pub.readContract({ address: vault, abi: mandateVaultAbi, functionName: "positions" })) as [bigint, bigint];
  const aL = (await ctx.pub.readContract({ address: vault, abi: mandateVaultAbi, functionName: "activeL" })) as number;
  const aU = (await ctx.pub.readContract({ address: vault, abi: mandateVaultAbi, functionName: "activeU" })) as number;
  const [i0, i1] = await idleByCurrency(ctx, vault);
  const sp = BigInt(await extsload(ctx, BigInt(poolStateSlot(poolId)))) & ((1n << 160n) - 1n);
  const [r0, r1] = amountsForLiquidity(sp, aLiq, aL, aU);
  return (liquidityForAmounts(sp, l, u, i0 + r0, i1 + r1) * pct) / 100n;
}

/** Idle balances in POOL order (currency0, currency1): never assume which token sorts first. */
async function idleByCurrency(ctx: Ctx, vault: Address): Promise<[bigint, bigint]> {
  const key = await poolKeyOf(ctx, vault);
  const bal = (t: Address) => ctx.pub.readContract({ address: t, abi: erc20Abi, functionName: "balanceOf", args: [vault] });
  const [a, b] = await Promise.all([bal(key.currency0), bal(key.currency1)]);
  return [a, b];
}

export { feeGrowthInside, feesOwed, poolStateSlot } from "@substrate/adherence";

const EXTSLOAD_ABI = [
  { type: "function", name: "extsload", stateMutability: "view", inputs: [{ type: "bytes32" }], outputs: [{ type: "bytes32" }] },
] as const;

async function extsload(ctx: Ctx, slot: bigint): Promise<Hex> {
  return (await ctx.pub.readContract({
    address: ctx.d.poolManager,
    abi: EXTSLOAD_ABI,
    functionName: "extsload",
    args: [numberToHex(slot, { size: 32 })],
  })) as Hex;
}

/** Uncollected fees of a vault position (shared reader in @substrate/adherence). */
export function pendingFees(ctx: Ctx, stateSlot: bigint, owner: Address, l: number, u: number, salt: bigint) {
  return readPendingFees(async (slot) => BigInt(await extsload(ctx, slot)), stateSlot, owner, l, u, salt);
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
    maxPublicRebaseNavBps: number;
  };
}

/** Vault holdings read on chain: idle balances + both positions at the current pool price, valued at NAV. */
export async function holdings(ctx: Ctx, vault: Address, nav: bigint): Promise<VaultHoldings> {
  const read = (functionName: string) =>
    ctx.pub.readContract({ address: vault, abi: mandateVaultAbi, functionName: functionName as never }) as Promise<never>;
  const [[bLiq, aLiq], baseL, baseU, activeL, activeU] = (await Promise.all([
    read("positions"),
    read("baseL"),
    read("baseU"),
    read("activeL"),
    read("activeU"),
  ])) as [[bigint, bigint], number, number, number, number];
  const [i0, i1] = await idleByCurrency(ctx, vault);
  const st = BigInt(poolStateSlot(await poolIdOf(ctx, vault)));
  const sp = BigInt(await extsload(ctx, st)) & ((1n << 160n) - 1n); // exact sqrtPriceX96, not the tick floor
  const [b0, b1] = amountsForLiquidity(sp, bLiq, baseL, baseU);
  const [a0, a1] = amountsForLiquidity(sp, aLiq, activeL, activeU);
  // fees owed but not collected yet belong to the vault too (otherwise a vault that rebalances "earns" them)
  const [fb0, fb1] = await pendingFees(ctx, st, vault, baseL, baseU, 0n);
  const [fa0, fa1] = await pendingFees(ctx, st, vault, activeL, activeU, 1n);
  const t0 = i0 + b0 + a0 + fb0 + fa0;
  const t1 = i1 + b1 + a1 + fb1 + fa1;
  // USD at NAV: the asset (USDe) 1:1, the yield token (sUSDe) at nav/1e18 USDe, whichever currency each one is
  const assetIs0 = ctx.d.usde.toLowerCase() < ctx.d.susde.toLowerCase();
  const [asset, yieldAmt] = assetIs0 ? [t0, t1] : [t1, t0];
  const valueAtNav = asset + (yieldAmt * nav) / 10n ** 18n;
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

const keyCache = new Map<string, PoolKeyT>();
const idCache = new Map<string, Hex>();

/** A vault's PoolKey and PoolId never change: read once. */
export async function poolKeyOf(ctx: Ctx, vault: Address): Promise<PoolKeyT> {
  const k = vault.toLowerCase();
  let v = keyCache.get(k);
  if (!v) {
    v = (await ctx.pub.readContract({ address: vault, abi: mandateVaultAbi, functionName: "poolKey" })) as PoolKeyT;
    keyCache.set(k, v);
  }
  return v;
}

export async function poolIdOf(ctx: Ctx, vault: Address): Promise<Hex> {
  const k = vault.toLowerCase();
  let v = idCache.get(k);
  if (!v) {
    v = (await ctx.pub.readContract({ address: vault, abi: mandateVaultAbi, functionName: "poolId" })) as Hex;
    idCache.set(k, v);
  }
  return v;
}
