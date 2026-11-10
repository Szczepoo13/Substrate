/**
 * Freeze backtest engine: replays a historical tick series and a NAV series through the SAME price rules the hook
 * applies (LocalEma with drag clamp + NAV anchor, prevClose, band, exec deviation) and reports how often an allocator
 * move would have been refused. Pure and deterministic: data adapters live in backtest.ts.
 */
export interface MandateParams {
  maxDiscountBps: number;
  premiumTolBps: number;
  maxExecDeviationBps: number;
  emaTauSec: number;
  maxMovePerSecQ: number; // Q32.32 ticks per second
  yieldIsCurrency1: boolean;
}

export const DEMO_MANDATE: MandateParams = {
  maxDiscountBps: 30,
  premiumTolBps: 10,
  maxExecDeviationBps: 5,
  emaTauSec: 600,
  maxMovePerSecQ: 2 ** 31,
  yieldIsCurrency1: true,
};

/** Close tick of a block (the tick after its last swap). */
export interface TickPoint {
  t: number; // unix seconds
  tick: number;
}

export interface NavPoint {
  t: number;
  rate: number; // asset per 1 yield token (e.g. 1.2575)
}

export interface BacktestResult {
  samples: number;
  sampleSec: number;
  spanSec: number;
  blockedPct: number;
  outOfBandPct: number;
  byReason: { OUT_OF_BAND: number; EXEC_DEVIATION: number };
  episodes: number;
  medianEpisodeSec: number;
  p95EpisodeSec: number;
  maxEpisodeSec: number;
  meanAbsDiscountBps: number;
}

const Q = 2 ** 32;
const MAX_DT = 86_400;

/** NAV tick (floor) for the pool orientation, as MandateLib.navTicks. */
export function navTick(rate: number, yieldIsCurrency1: boolean): number {
  const price = yieldIsCurrency1 ? 1 / rate : rate;
  return Math.floor(Math.log(price) / Math.log(1.0001));
}

export function band(rate: number, m: MandateParams): { lo: number; hi: number; nav: number } {
  const nav = navTick(rate, m.yieldIsCurrency1);
  const [below, above] = m.yieldIsCurrency1 ? [m.premiumTolBps, m.maxDiscountBps] : [m.maxDiscountBps, m.premiumTolBps];
  return { lo: nav - below, hi: nav + 1 + above, nav };
}

/** LocalEma.step in floating Q32.32 (same clamp order: drag first, then band anchor). */
export function emaStep(emaQ: number, tick: number, dt: number, m: MandateParams, lo?: number, hi?: number): number {
  if (dt <= 0) return emaQ;
  dt = Math.min(dt, MAX_DT);
  let x = tick * Q;
  const maxMove = m.maxMovePerSecQ * dt;
  x = Math.min(Math.max(x, emaQ - maxMove), emaQ + maxMove);
  if (lo !== undefined && hi !== undefined) x = Math.min(Math.max(x, lo * Q), hi * Q);
  return emaQ + Math.trunc(((x - emaQ) * dt) / (dt + m.emaTauSec));
}

function navAt(navs: NavPoint[], t: number): number {
  let r = navs[0].rate;
  for (const n of navs) {
    if (n.t > t) break;
    r = n.rate;
  }
  return r;
}

function percentile(xs: number[], p: number): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))];
}

/**
 * Walks time in `sampleSec` steps. The price memory is written at each close (first touch of the next block, as
 * beforeSwap does); between closes a move would see the lazy view: tick = last close, prevClose = tick.
 */
export function runBacktest(ticks: TickPoint[], navs: NavPoint[], m: MandateParams = DEMO_MANDATE, sampleSec = 60): BacktestResult {
  if (ticks.length < 2 || !navs.length) throw new Error("need at least 2 ticks and 1 NAV point");
  const pts = [...ticks].sort((a, b) => a.t - b.t);
  let emaQ = pts[0].tick * Q;
  let lastTs = pts[0].t;
  let close = pts[0].tick;
  let i = 1;
  const t0 = pts[0].t;
  const t1 = pts[pts.length - 1].t;
  let samples = 0;
  let blocked = 0;
  let oob = 0;
  let discAcc = 0;
  const byReason = { OUT_OF_BAND: 0, EXEC_DEVIATION: 0 };
  const episodes: number[] = [];
  let run = 0;

  for (let t = t0; t <= t1; t += sampleSec) {
    // apply every close up to t (memory write at the first swap of each later block)
    while (i < pts.length && pts[i].t <= t) {
      const b = band(navAt(navs, pts[i].t), m);
      emaQ = emaStep(emaQ, close, pts[i].t - lastTs, m, b.lo, b.hi);
      lastTs = pts[i].t;
      close = pts[i].tick;
      i++;
    }
    const b = band(navAt(navs, t), m);
    const ema = emaStep(emaQ, close, t - lastTs, m, b.lo, b.hi); // lazy view
    const inBand = close >= b.lo && close < b.hi;
    const execDev = Math.abs(close * Q - ema) > m.maxExecDeviationBps * Q;
    samples++;
    discAcc += Math.abs(close - b.nav);
    if (!inBand) {
      oob++;
      byReason.OUT_OF_BAND++;
    } else if (execDev) byReason.EXEC_DEVIATION++;
    if (!inBand || execDev) {
      blocked++;
      run++;
    } else if (run) {
      episodes.push(run * sampleSec);
      run = 0;
    }
  }
  if (run) episodes.push(run * sampleSec);
  const pct = (n: number) => Math.round((10_000 * n) / samples) / 100;
  return {
    samples,
    sampleSec,
    spanSec: t1 - t0,
    blockedPct: pct(blocked),
    outOfBandPct: pct(oob),
    byReason: { OUT_OF_BAND: pct(byReason.OUT_OF_BAND), EXEC_DEVIATION: pct(byReason.EXEC_DEVIATION) },
    episodes: episodes.length,
    medianEpisodeSec: percentile(episodes, 0.5),
    p95EpisodeSec: percentile(episodes, 0.95),
    maxEpisodeSec: episodes.length ? Math.max(...episodes) : 0,
    meanAbsDiscountBps: Math.round((100 * discAcc) / samples) / 100,
  };
}
