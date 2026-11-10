/** Uniswap v4 math in bigint, matching TickMath / SqrtPriceMath (rounded down) closely enough for reporting. */

export const Q96 = 1n << 96n;

/** Exact port of TickMath.getSqrtPriceAtTick. */
export function sqrtPriceAtTick(tick: number): bigint {
  const absTick = BigInt(Math.abs(tick));
  let price =
    (absTick & 0x1n) !== 0n ? 0xfffcb933bd6fad37aa2d162d1a594001n : 0x100000000000000000000000000000000n;
  const mul = (c: bigint) => (price = (price * c) >> 128n);
  if (absTick & 0x2n) mul(0xfff97272373d413259a46990580e213an);
  if (absTick & 0x4n) mul(0xfff2e50f5f656932ef12357cf3c7fdccn);
  if (absTick & 0x8n) mul(0xffe5caca7e10e4e61c3624eaa0941cd0n);
  if (absTick & 0x10n) mul(0xffcb9843d60f6159c9db58835c926644n);
  if (absTick & 0x20n) mul(0xff973b41fa98c081472e6896dfb254c0n);
  if (absTick & 0x40n) mul(0xff2ea16466c96a3843ec78b326b52861n);
  if (absTick & 0x80n) mul(0xfe5dee046a99a2a811c461f1969c3053n);
  if (absTick & 0x100n) mul(0xfcbe86c7900a88aedcffc83b479aa3a4n);
  if (absTick & 0x200n) mul(0xf987a7253ac413176f2b074cf7815e54n);
  if (absTick & 0x400n) mul(0xf3392b0822b70005940c7a398e4b70f3n);
  if (absTick & 0x800n) mul(0xe7159475a2c29b7443b29c7fa6e889d9n);
  if (absTick & 0x1000n) mul(0xd097f3bdfd2022b8845ad8f792aa5825n);
  if (absTick & 0x2000n) mul(0xa9f746462d870fdf8a65dc1f90e061e5n);
  if (absTick & 0x4000n) mul(0x70d869a156d2a1b890bb3df62baf32f7n);
  if (absTick & 0x8000n) mul(0x31be135f97d08fd981231505542fcfa6n);
  if (absTick & 0x10000n) mul(0x9aa508b5b7a84e1c677de54f3e99bc9n);
  if (absTick & 0x20000n) mul(0x5d6af8dedb81196699c329225ee604n);
  if (absTick & 0x40000n) mul(0x2216e584f5fa1ea926041bedfe98n);
  if (absTick & 0x80000n) mul(0x48a170391f7dc42444e8fa2n);
  if (tick > 0) price = ((1n << 256n) - 1n) / price;
  return (price >> 32n) + (price % (1n << 32n) === 0n ? 0n : 1n);
}

function amount0(sA: bigint, sB: bigint, liq: bigint): bigint {
  if (sA > sB) [sA, sB] = [sB, sA];
  return ((liq << 96n) * (sB - sA)) / sB / sA;
}

function amount1(sA: bigint, sB: bigint, liq: bigint): bigint {
  if (sA > sB) [sA, sB] = [sB, sA];
  return (liq * (sB - sA)) / Q96;
}

/** Token amounts of `liq` in [l, u) at sqrt price `sp` (PolicyLib.amounts). */
export function amountsForLiquidity(sp: bigint, liq: bigint, l: number, u: number): [bigint, bigint] {
  if (liq === 0n || l >= u) return [0n, 0n];
  const sA = sqrtPriceAtTick(l);
  const sB = sqrtPriceAtTick(u);
  if (sp <= sA) return [amount0(sA, sB, liq), 0n];
  if (sp >= sB) return [0n, amount1(sA, sB, liq)];
  return [amount0(sp, sB, liq), amount1(sA, sp, liq)];
}

/** token0 amount (may be negative) expressed in token1 at sqrt price `sp`. */
export function toToken1(sp: bigint, a0: bigint): bigint {
  return (((a0 * sp) / Q96) * sp) / Q96;
}

/** Port of LiquidityAmounts.getLiquidityForAmounts (rounded down). */
export function liquidityForAmounts(sp: bigint, l: number, u: number, a0: bigint, a1: bigint): bigint {
  let sA = sqrtPriceAtTick(l);
  let sB = sqrtPriceAtTick(u);
  if (sA > sB) [sA, sB] = [sB, sA];
  const l0 = (x: bigint, lo: bigint, hi: bigint) => (hi === lo ? 0n : (x * ((lo * hi) / Q96)) / (hi - lo));
  const l1 = (y: bigint, lo: bigint, hi: bigint) => (hi === lo ? 0n : (y * Q96) / (hi - lo));
  if (sp <= sA) return l0(a0, sA, sB);
  if (sp < sB) {
    const x = l0(a0, sp, sB);
    const y = l1(a1, sA, sp);
    return x < y ? x : y;
  }
  return l1(a1, sA, sB);
}

/** token1 amount (may be negative) expressed in token0 at sqrt price `sp`. */
export function toToken0(sp: bigint, a1: bigint): bigint {
  return (((a1 * Q96) / sp) * Q96) / sp;
}

/** floor(sqrt(n)) for bigint (OZ Math.sqrt). */
export function isqrt(n: bigint): bigint {
  if (n < 2n) return n;
  let x = 1n << BigInt(Math.ceil(n.toString(2).length / 2) + 1);
  for (;;) {
    const y = (x + n / x) >> 1n;
    if (y >= x) return x;
    x = y;
  }
}

/** Largest tick t with getSqrtPriceAtTick(t) <= sqrtP (TickMath.getTickAtSqrtPrice). */
export function tickAtSqrtPrice(sqrtP: bigint): number {
  let lo = -887272;
  let hi = 887272;
  while (lo < hi) {
    const mid = Math.floor((lo + hi + 1) / 2);
    if (sqrtPriceAtTick(mid) <= sqrtP) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Exact port of MandateLib.navTicks(rate, yieldIsCurrency1).navFloor (rate = asset per 1e18 yield token, wei). */
export function navTickExact(rate: bigint, yieldIsCurrency1: boolean): number {
  const ONE = 10n ** 18n;
  const priceX192 = yieldIsCurrency1 ? (ONE << 192n) / rate : (rate << 192n) / ONE;
  return tickAtSqrtPrice(isqrt(priceX192));
}
