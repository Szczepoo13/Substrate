/**
 * The mandate builder's run on the contracts: a second pool on the same two hooks, registered with the visitor's
 * mandate exactly as PoolFactory.createMandatePool registers one (registerPool on both hooks, then initialize both
 * pools at NAV, from the factory's address), with a vault on each side funded like the world's. The hook validates
 * the mandate itself (BadMandate), so the page can't hand it one the chain would refuse.
 */
import { decodeFunctionResult, encodeAbiParameters, erc20Abi, keccak256, maxUint256, type Abi, type Address, type Hex } from "viem";
import { iPoolManagerAbi, mandateVaultAbi, navOracleAbi, poolFactoryAbi, substrateMandateHookAbi } from "@substrate/abi";
import { isqrt } from "@adh/math.ts";
import type { Chain, World } from "./engine";

const HOOK = substrateMandateHookAbi as Abi;
const VAULT = mandateVaultAbi as Abi;
const FACTORY = poolFactoryAbi as Abi;
const PM = iPoolManagerAbi as Abi;
const NAV = navOracleAbi as Abi;
const ERC20 = erc20Abi as Abi;

/** next to the world's own pools (fee 100) on the same hooks: a pool is its key, so another fee is another pool */
const FEE = 500;
const DRIFT = 10;

export interface PriceRules {
  maxDiscountBps: number;
  premiumTolBps: number;
  maxExecDeviationBps: number;
  maxIntraBlockBps: number;
}

export const DEFAULT_RULES: PriceRules = { maxDiscountBps: 30, premiumTolBps: 10, maxExecDeviationBps: 5, maxIntraBlockBps: 10 };

/** The demo mandate with the visitor's price rules. The range width stays inside what the band allows (the hook's
 *  own rule: maxActiveWidth <= band width + 2 * drift). */
export function mandateWith(p: PriceRules) {
  const maxW = Math.min(60, p.maxDiscountBps + p.premiumTolBps + 2 * DRIFT);
  return {
    maxDiscountBps: p.maxDiscountBps,
    premiumTolBps: p.premiumTolBps,
    maxExecDeviationBps: p.maxExecDeviationBps,
    maxIntraBlockBps: p.maxIntraBlockBps,
    minActiveWidth: Math.min(30, maxW),
    maxActiveWidth: maxW,
    activeMarginTicks: 5,
    activeCooldown: 4 * 3600,
    maxActiveRatio: 12,
    baseDriftTicks: DRIFT,
    maxPublicRebaseNavBps: 5,
    maxOracleAge: 86_400,
    emaTauSec: 600,
    maxMovePerSecQ: 2 ** 31,
    maxLpValue: (1n << 128n) - 1n,
  };
}

export interface BuilderWorld extends World {
  factory: Address;
  curator: Address;
  oracle: Address;
}

function poolId(k: { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address }): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }],
      [k.currency0, k.currency1, k.fee, k.tickSpacing, k.hooks],
    ),
  );
}

/** Registers the pool pair with the visitor's rules and sets up its two vaults; returns the world to play it in. */
export async function withMandate(c: Chain, w: BuilderWorld, p: PriceRules): Promise<World> {
  const m = mandateWith(p);
  const keys = [w.enforceHook, w.shadowHook].map((hooks) => ({ currency0: w.currency0, currency1: w.currency1, fee: FEE, tickSpacing: w.tickSpacing, hooks }));
  for (const k of keys) await c.send(w.factory, k.hooks, HOOK, "registerPool", [k, m, w.curator, w.oracle, true, false]);
  // MandateLib.sqrtPriceAtNav with the yield token (sUSDe) as currency1: price = 1e18 / rate
  const rate = await c.read<bigint>(w.oracle, NAV, "rate");
  const sqrtP = isqrt(((10n ** 18n) << 192n) / rate);
  for (const k of keys) await c.send(w.factory, w.poolManager, PM, "initialize", [k, sqrtP]);
  const vaults: Address[] = [];
  for (const k of keys) {
    // the trader holds the world's spare tokens, so it owns these vaults; the world's allocator runs them
    const r = await c.send(w.trader, w.factory, FACTORY, "createVault", [k, w.allocator]);
    const v = decodeFunctionResult({ abi: FACTORY, functionName: "createVault", data: r.returnData }) as Address;
    await c.send(w.curator, k.hooks, HOOK, "setVaultApproval", [poolId(k), v, true]);
    for (const t of [w.currency0, w.currency1]) await c.send(w.trader, t, ERC20, "approve", [v, maxUint256]);
    await c.send(w.trader, v, VAULT, "deposit", [1_000_000n * 10n ** 18n, 800_000n * 10n ** 18n]);
    await c.send(w.trader, v, VAULT, "rebaseBase", []);
    vaults.push(v);
  }
  return { ...w, fee: FEE, enforceVault: vaults[0], shadowVault: vaults[1], enforcePoolId: poolId(keys[0]), shadowPoolId: poolId(keys[1]) };
}
