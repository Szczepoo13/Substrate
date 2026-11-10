/**
 * Uncollected LP fees read straight from PoolManager storage (extsload), ported from StateLibrary.getFeeGrowthInside
 * and Position fee accounting. Shared by the scenario recorder and the live dashboard, so a vault that rebalances
 * (and thereby collects) doesn't look richer than one that doesn't.
 */
import { encodeAbiParameters, encodePacked, keccak256, numberToHex, type Address, type Hex } from "viem";

const U256 = 1n << 256n;
const Q128 = 1n << 128n;
const sub = (a: bigint, b: bigint) => (((a - b) % U256) + U256) % U256; // unchecked uint256 math

/** StateLibrary: pools mapping at slot 6; slot0 is the first word of Pool.State. */
export function poolStateSlot(poolId: Hex): Hex {
  return keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [poolId, 6n]));
}

/** StateLibrary.getFeeGrowthInside (unchecked uint256 math). */
export function feeGrowthInside(
  tick: number,
  l: number,
  u: number,
  g0: bigint,
  g1: bigint,
  lo0: bigint,
  lo1: bigint,
  up0: bigint,
  up1: bigint,
): [bigint, bigint] {
  if (tick < l) return [sub(lo0, up0), sub(lo1, up1)];
  if (tick >= u) return [sub(up0, lo0), sub(up1, lo1)];
  return [sub(sub(g0, lo0), up0), sub(sub(g1, lo1), up1)];
}

/** Position fee accounting: liquidity * (inside - insideLast) / 2^128, with uint256 wrap-around. */
export function feesOwed(liq: bigint, inside: bigint, last: bigint): bigint {
  return (sub(inside, last) * liq) / Q128;
}

/** Reads one PoolManager storage word (e.g. via `extsload`). */
export type SlotReader = (slot: bigint) => Promise<bigint>;

/** Uncollected fees (token0, token1) of the position (owner, l, u, salt) in the pool at `stateSlot`. */
export async function readPendingFees(
  read: SlotReader,
  stateSlot: bigint,
  owner: Address,
  l: number,
  u: number,
  salt: bigint,
): Promise<[bigint, bigint]> {
  if (l >= u) return [0n, 0n];
  const posKey = keccak256(encodePacked(["address", "int24", "int24", "bytes32"], [owner, l, u, numberToHex(salt, { size: 32 })]));
  const posSlot = BigInt(keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [posKey, stateSlot + 6n])));
  const tickSlot = (t: number) => BigInt(keccak256(encodeAbiParameters([{ type: "int24" }, { type: "uint256" }], [t, stateSlot + 4n])));
  const slots = [posSlot, posSlot + 1n, posSlot + 2n, stateSlot + 1n, stateSlot + 2n, stateSlot, tickSlot(l) + 1n, tickSlot(l) + 2n, tickSlot(u) + 1n, tickSlot(u) + 2n];
  const [liqW, last0, last1, g0, g1, s0, lo0, lo1, up0, up1] = await Promise.all(slots.map(read));
  const liq = liqW & ((1n << 128n) - 1n);
  if (liq === 0n) return [0n, 0n];
  let tick = Number((s0 >> 160n) & 0xffffffn); // slot0: sqrtPrice(160) | tick(24) | ...
  if (tick >= 0x800000) tick -= 0x1000000;
  const [in0, in1] = feeGrowthInside(tick, l, u, g0, g1, lo0, lo1, up0, up1);
  return [feesOwed(liq, in0, last0), feesOwed(liq, in1, last1)];
}
