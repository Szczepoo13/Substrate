/**
 * Mandate Replay: the hook's checks, run off-chain over a pool's history. Feed it the pool's swaps, the NAV updates
 * and one LP's liquidity moves in order; it keeps the same state the hook keeps (the price memory, the oracle's last
 * NAV, each vault's ranges and cooldown) and returns the verdict the hook would give each move, with the same reason
 * codes. Exact integer ports of LocalEma.step, MandateLib.toPoolTicks, the price checks, the base and active checks
 * and the value checks (Q32.32 EMA, TickMath, SqrtPriceMath rounding), so on the demo recording it reproduces every
 * HookVerdict of the SHADOW hook (test/mandate-replay.test.ts).
 */
import { amountsForLiquidity, isqrt, sqrtPriceAtTick, tickAtSqrtPrice, toToken1 } from "./math.ts";
import type { ReasonName } from "./types.ts";

export interface ReplayMandate {
  maxDiscountBps: number;
  premiumTolBps: number;
  maxExecDeviationBps: number;
  maxIntraBlockBps: number;
  minActiveWidth: number;
  maxActiveWidth: number;
  activeMarginTicks: number;
  activeCooldownSec: number;
  baseDriftTicks: number;
  maxActiveRatio: number;
  maxLpValue: bigint;
  emaTauSec: number;
  maxMovePerSecQ: number;
  maxOracleAgeSec: number;
}

export type Salt = "base" | "active";
/** what the vault told the hook (hookData). Off-chain it is inferred from the transaction (see actionsByTx). */
export type Action = "REBALANCE" | "REBASE" | "OWNER_EXIT";

export type ReplayEvent =
  | { kind: "swap"; block: number; ts: number; tick: number }
  /** a look at the price rules at this moment (as a move sent now would see them); changes nothing */
  | { kind: "probe"; block: number; ts: number; id: number }
  | { kind: "nav"; block: number; ts: number; rate: bigint }
  | {
      kind: "modify";
      block: number;
      ts: number;
      tx: string;
      logIndex: number;
      owner: string;
      tickLower: number;
      tickUpper: number;
      liquidityDelta: bigint;
      salt: Salt;
      action: Action;
    };

export interface ReplayVerdict {
  block: number;
  ts: number;
  tx: string;
  logIndex: number;
  owner: string;
  op: "add" | "remove";
  salt: Salt;
  tickLower: number;
  tickUpper: number;
  approved: boolean;
  reason?: ReasonName;
  tick: number;
  prevClose: number;
  ema: number;
  navTick: number;
  bandLo: number;
  bandHi: number;
}

export interface ReplayInit {
  /** the pool's tick before the first event */
  tick: number;
  /** the oracle's NAV before the first event, and when it was set */
  rate: bigint;
  lastUpdate: number;
  /** the price memory before the first event; default: a fresh memory at `tick` (as beforeInitialize writes) */
  emaQ?: bigint;
  prevClose?: number;
  lastTs?: number;
  lastBlock?: number;
  /** positions and vault records that already exist when the replay starts */
  positions?: { owner: string; tickLower: number; tickUpper: number; salt: Salt; liquidity: bigint }[];
  vaults?: { owner: string; baseL: number; baseU: number; activeL: number; activeU: number; lastActiveChange: number }[];
}

export interface ReplayOptions {
  yieldIsCurrency1: boolean;
  init: ReplayInit;
  /** ratio and cap need the vault's base and active split; off for an LP that isn't shaped like a mandate vault */
  checkValue?: boolean;
  /** stacking and the base rules assume one base and one active range per vault; off for other LP shapes */
  checkStructure?: boolean;
}

const Q = 1n << 32n;
const MAX_DT = 86_400;
const MIN_TICK = -887_272;
const MAX_TICK = 887_272;
const ONE = 10n ** 18n;

/** MandateLib.toPoolTicks: [bandLo, bandHi) and the NAV tick (floor), rounded outward. */
export function bandAt(rate: bigint, m: ReplayMandate, yieldIsCurrency1: boolean): { bandLo: number; bandHi: number; navTick: number } {
  const priceX192 = yieldIsCurrency1 ? (ONE << 192n) / rate : (rate << 192n) / ONE;
  const s = isqrt(priceX192);
  const navFloor = tickAtSqrtPrice(s);
  const navCeil = sqrtPriceAtTick(navFloor) === s ? navFloor : navFloor + 1;
  const [below, above] = yieldIsCurrency1 ? [m.premiumTolBps, m.maxDiscountBps] : [m.maxDiscountBps, m.premiumTolBps];
  return { bandLo: Math.max(MIN_TICK, navFloor - below), bandHi: Math.min(MAX_TICK, navCeil + above), navTick: navFloor };
}

interface Mem {
  emaQ: bigint;
  prevClose: number;
  lastTs: number;
  lastBlock: number;
}

const clamp = (v: bigint, lo: bigint, hi: bigint) => (v < lo ? lo : v > hi ? hi : v);
const abs = (v: bigint) => (v < 0n ? -v : v);

/** LocalEma.step */
export function emaStep(mem: Mem, tick: number, nowTs: number, m: ReplayMandate, band?: { bandLo: number; bandHi: number }): bigint {
  let dt = nowTs > mem.lastTs ? nowTs - mem.lastTs : 0;
  if (dt === 0) return mem.emaQ;
  if (dt > MAX_DT) dt = MAX_DT;
  const ema = mem.emaQ;
  let x = BigInt(tick) * Q;
  const maxMove = BigInt(m.maxMovePerSecQ) * BigInt(dt);
  x = clamp(x, ema - maxMove, ema + maxMove);
  if (band && band.bandLo <= band.bandHi) x = clamp(x, BigInt(band.bandLo) * Q, BigInt(band.bandHi) * Q);
  return ema + ((x - ema) * BigInt(dt)) / (BigInt(dt) + BigInt(m.emaTauSec)); // BigInt division truncates like int256
}

const floorTick = (emaQ: bigint) => Number(emaQ >> 32n);
const ceilTick = (emaQ: bigint) => {
  const f = emaQ >> 32n;
  return Number(f << 32n === emaQ ? f : f + 1n);
};

function value(sqrtP: bigint, liq: bigint, l: number, u: number): bigint {
  const [a0, a1] = amountsForLiquidity(sqrtP, liq, l, u);
  return a1 + toToken1(sqrtP, a0);
}

/** The verdicts, and the price memory and tick the replay ends with (to compare with the hook's own storage). */
export interface ReplayRun {
  verdicts: ReplayVerdict[];
  probes: { id: number; ts: number; reason?: ReasonName }[];
  memory: { emaQ: bigint; prevClose: number; lastTs: number; lastBlock: number };
  tick: number;
}

export function replayMandate(events: ReplayEvent[], m: ReplayMandate, o: ReplayOptions): ReplayVerdict[] {
  return replayRun(events, m, o).verdicts;
}

export function replayRun(events: ReplayEvent[], m: ReplayMandate, o: ReplayOptions): ReplayRun {
  const checkValue = o.checkValue ?? true;
  const checkStructure = o.checkStructure ?? true;
  const bands = new Map<bigint, { bandLo: number; bandHi: number; navTick: number }>();
  const bandOf = (r: bigint) => {
    let x = bands.get(r);
    if (!x) bands.set(r, (x = bandAt(r, m, o.yieldIsCurrency1)));
    return x;
  };
  const probes: { id: number; ts: number; reason?: ReasonName }[] = [];
  let tick = o.init.tick;
  let rate = o.init.rate;
  let lastUpdate = o.init.lastUpdate;
  let mem: Mem = {
    emaQ: o.init.emaQ ?? BigInt(o.init.tick) * Q,
    prevClose: o.init.prevClose ?? o.init.tick,
    lastTs: o.init.lastTs ?? 0,
    lastBlock: o.init.lastBlock ?? -1,
  };
  const liq = new Map<string, bigint>(); // owner|l|u|salt -> liquidity
  const vaults = new Map<string, { baseL: number; baseU: number; activeL: number; activeU: number; lastActiveChange: number }>();
  const key = (owner: string, l: number, u: number, s: Salt) => `${owner}|${l}|${u}|${s}`;
  for (const p of o.init.positions ?? []) liq.set(key(p.owner, p.tickLower, p.tickUpper, p.salt), p.liquidity);
  for (const v of o.init.vaults ?? []) vaults.set(v.owner, { ...v });
  const liqOf = (owner: string, l: number, u: number, s: Salt) => (l >= u ? 0n : (liq.get(key(owner, l, u, s)) ?? 0n));
  const vaultOf = (owner: string) => {
    let v = vaults.get(owner);
    if (!v) vaults.set(owner, (v = { baseL: 0, baseU: 0, activeL: 0, activeU: 0, lastActiveChange: 0 }));
    return v;
  };
  const validRate = (r: bigint) => r >= 10n ** 9n && r <= 10n ** 27n;
  const rateOk = () => validRate(rate);
  // the hook's bandOf reverts on such a rate; the oracles never store one (C17), so a replay can't start from one
  if (!validRate(rate)) throw new Error(`initial NAV rate ${rate} outside [1e9, 1e27]`);
  const fresh = (ts: number) => lastUpdate >= ts || ts - lastUpdate <= m.maxOracleAgeSec;
  const out: ReplayVerdict[] = [];

  for (const e of events) {
    if (e.kind === "nav") {
      // NavOracle / ReactiveNavOracle ignore a raw rate outside [1e9, 1e27] (NavIgnored, C17): it never becomes the
      // stored NAV, so every band below is computed from a valid rate
      if (!validRate(e.rate)) continue;
      rate = e.rate;
      lastUpdate = e.ts;
      continue;
    }
    if (e.kind === "swap") {
      // beforeSwap: the first swap of a block writes the memory from the tick before it (the last close)
      if (mem.lastBlock !== e.block) {
        const band = rateOk() && fresh(e.ts) ? bandOf(rate) : undefined;
        mem = { emaQ: emaStep(mem, tick, e.ts, m, band), prevClose: tick, lastTs: e.ts, lastBlock: e.block };
      }
      tick = e.tick;
      continue;
    }
    if (e.kind === "probe") {
      const b = bandOf(rate);
      const f = fresh(e.ts);
      const [pc, eq] = mem.lastBlock === e.block ? [mem.prevClose, mem.emaQ] : [tick, emaStep(mem, tick, e.ts, m, f ? b : undefined)];
      const reason: ReasonName | undefined = !f
        ? "ORACLE_STALE"
        : tick < b.bandLo || tick >= b.bandHi
          ? "OUT_OF_BAND"
          : abs(BigInt(pc) * Q - eq) > BigInt(m.maxExecDeviationBps) * Q
            ? "EXEC_DEVIATION"
            : Math.abs(tick - pc) > m.maxIntraBlockBps
              ? "INTRA_BLOCK"
              : undefined;
      probes.push({ id: e.id, ts: e.ts, reason });
      continue;
    }

    // a liquidity move: pokes (delta 0) and the owner's exit are never checked
    if (e.liquidityDelta === 0n || e.action === "OWNER_EXIT") {
      liq.set(key(e.owner, e.tickLower, e.tickUpper, e.salt), liqOf(e.owner, e.tickLower, e.tickUpper, e.salt) + e.liquidityDelta);
      continue;
    }
    const add = e.liquidityDelta > 0n;
    const b = bandOf(rate);
    const isFresh = fresh(e.ts);
    let prevClose: number;
    let emaQ: bigint;
    if (mem.lastBlock === e.block) {
      prevClose = mem.prevClose;
      emaQ = mem.emaQ;
    } else {
      prevClose = tick; // lazy view: what beforeSwap would write on the first swap of this block
      emaQ = emaStep(mem, tick, e.ts, m, isFresh ? b : undefined);
    }
    const v = vaultOf(e.owner);
    let reason: ReasonName | undefined;

    // _priceChecks
    const priceChecks = (): ReasonName | undefined => {
      if (!isFresh) return "ORACLE_STALE";
      if (tick < b.bandLo || tick >= b.bandHi) return "OUT_OF_BAND";
      if (abs(BigInt(prevClose) * Q - emaQ) > BigInt(m.maxExecDeviationBps) * Q) return "EXEC_DEVIATION";
      if (Math.abs(tick - prevClose) > m.maxIntraBlockBps) return "INTRA_BLOCK";
      return undefined;
    };
    // _checkValue: ratio and cap on the post-operation liquidity, valued at floor(EMA)
    const checkValues = (): ReasonName | undefined => {
      if (!checkValue) return undefined;
      const sqrtP = sqrtPriceAtTick(floorTick(emaQ));
      const post = (s: Salt) => {
        const [l, u] = e.salt === s ? [e.tickLower, e.tickUpper] : s === "base" ? [v.baseL, v.baseU] : [v.activeL, v.activeU];
        if (l >= u) return 0n;
        let x = liqOf(e.owner, l, u, s);
        if (e.salt === s) x += e.liquidityDelta;
        return x <= 0n ? 0n : value(sqrtP, x, l, u);
      };
      const baseVal = post("base");
      const activeVal = post("active");
      if (activeVal * BigInt(m.maxActiveRatio) > baseVal) return "RATIO";
      if (baseVal + activeVal > m.maxLpValue) return "CAP";
      return undefined;
    };

    if (add) {
      reason = priceChecks();
      if (!reason) {
        if (e.salt === "base") {
          if (!checkStructure) reason = undefined;
          else if (e.action !== "REBASE") reason = "BAD_ACTION";
          else if (e.tickLower > b.bandLo - m.baseDriftTicks || e.tickUpper < b.bandHi + m.baseDriftTicks) reason = "BASE_COVERAGE";
          else if ((e.tickLower !== v.baseL || e.tickUpper !== v.baseU) && liqOf(e.owner, v.baseL, v.baseU, "base") !== 0n) reason = "RANGE_STACKED";
        } else {
          const lo = Math.min(tick, floorTick(emaQ), b.navTick) - m.activeMarginTicks;
          const hi = Math.max(tick, ceilTick(emaQ), b.navTick) + m.activeMarginTicks;
          const width = e.tickUpper - e.tickLower;
          const same = e.tickLower === v.activeL && e.tickUpper === v.activeU;
          if (!(e.tickLower <= lo && e.tickUpper > hi)) reason = "NOT_CONTAINED";
          else if (width < m.minActiveWidth || width > m.maxActiveWidth) reason = "WIDTH";
          else if (checkStructure && !same && liqOf(e.owner, v.activeL, v.activeU, "active") !== 0n) reason = "RANGE_STACKED";
          else if (!(e.action === "REBASE" && same) && e.ts < v.lastActiveChange + m.activeCooldownSec) reason = "COOLDOWN";
        }
      }
      if (!reason) reason = checkValues();
    } else if (e.salt === "active") {
      reason = priceChecks();
    } else {
      reason = e.action !== "REBASE" ? "BAD_ACTION" : checkValues();
    }

    out.push({
      block: e.block,
      ts: e.ts,
      tx: e.tx,
      logIndex: e.logIndex,
      owner: e.owner,
      op: add ? "add" : "remove",
      salt: e.salt,
      tickLower: e.tickLower,
      tickUpper: e.tickUpper,
      approved: !reason,
      reason,
      tick,
      prevClose,
      ema: floorTick(emaQ),
      navTick: b.navTick,
      bandLo: b.bandLo,
      bandHi: b.bandHi,
    });

    // a stacked range is refused in both modes (R9), whichever rule failed first: the move never happens, so nothing
    // is recorded or added (the reason above stays the first failing rule, as the protected pool reports it)
    if (reason && add && checkStructure) {
      const [l, u] = e.salt === "base" ? [v.baseL, v.baseU] : [v.activeL, v.activeU];
      if ((e.tickLower !== l || e.tickUpper !== u) && liqOf(e.owner, l, u, e.salt) !== 0n) continue;
    }
    // _record (adds only; SHADOW records even a refused move, as the twin executes it)
    if (add) {
      if (e.salt === "base") [v.baseL, v.baseU] = [e.tickLower, e.tickUpper];
      else if (e.tickLower !== v.activeL || e.tickUpper !== v.activeU) {
        [v.activeL, v.activeU] = [e.tickLower, e.tickUpper];
        v.lastActiveChange = e.ts;
      }
    }
    liq.set(key(e.owner, e.tickLower, e.tickUpper, e.salt), liqOf(e.owner, e.tickLower, e.tickUpper, e.salt) + e.liquidityDelta);
  }
  return { verdicts: out, probes, memory: { ...mem }, tick };
}

/** The action a vault passed in each transaction, from what it did there: a base move means REBASE, removes with no
 *  add mean the owner's exit (withdraw / migrateTo), anything else is a REBALANCE. */
export function actionsByTx(moves: { tx: string; owner: string; salt: Salt; liquidityDelta: bigint }[]): Map<string, Action> {
  const by = new Map<string, { base: boolean; add: boolean; remove: boolean }>();
  for (const x of moves) {
    if (x.liquidityDelta === 0n) continue;
    const k = `${x.tx}|${x.owner}`;
    const s = by.get(k) ?? { base: false, add: false, remove: false };
    if (x.salt === "base") s.base = true;
    if (x.liquidityDelta > 0n) s.add = true;
    else s.remove = true;
    by.set(k, s);
  }
  const out = new Map<string, Action>();
  for (const [k, s] of by) out.set(k, !s.add ? "OWNER_EXIT" : s.base ? "REBASE" : "REBALANCE");
  return out;
}
