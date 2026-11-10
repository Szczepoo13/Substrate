import { decodeEventLog, type Abi, type Address, type Hex } from "viem";
import { iPoolManagerAbi, mandateVaultAbi, substrateMandateHookAbi } from "@substrate/abi";
import type { ChainLog, Frame, LogSource, Mode, ReasonName, RunMeta, VaultHoldings } from "./types.ts";
import { REASONS } from "./types.ts";
import type { AllocatorKpi, BlockedSummary, Report, Verdict } from "./report-types.ts";
import { amountsForLiquidity, sqrtPriceAtTick, toToken1, Q96 } from "./math.ts";

export interface ReportOptions {
  /** settled-markout horizon in seconds (demo T <= 2h) */
  markoutHorizonSec?: number;
}

interface VaultRef {
  vault: Address;
  label: string;
  address: Address;
  mode: Mode;
  poolId: Hex;
}

const lc = (a: string) => a.toLowerCase();

/** Decodes all logs into verdicts and per-allocator KPIs. Pure function of (logs, meta, frames). */
export async function computeReport(source: LogSource, meta: RunMeta, frames: Frame[], opts: ReportOptions = {}): Promise<Report> {
  const horizon = opts.markoutHorizonSec ?? 2 * 3600;
  const vaults: VaultRef[] = meta.allocators.flatMap((a) => [
    { vault: a.enforceVault, label: a.label, address: a.address, mode: "ENFORCE" as Mode, poolId: meta.enforcePoolId },
    { vault: a.shadowVault, label: a.label, address: a.address, mode: "SHADOW" as Mode, poolId: meta.shadowPoolId },
  ]);
  const byVault = new Map(vaults.map((v) => [lc(v.vault), v]));

  const logs = await source.getLogs({
    address: [...vaults.map((v) => v.vault), meta.enforceHook, meta.shadowHook, meta.poolManager],
  });
  logs.sort((a, b) => (a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1));

  const verdicts: Verdict[] = [];
  const swaps: { poolId: Hex; blockNumber: bigint; tick: number }[] = [];
  const activeSets: { vault: string; blockNumber: bigint }[] = [];
  const migratedAt = new Map<string, bigint>();
  const accepted = new Map<string, number>();
  const rejections = new Map<string, Partial<Record<ReasonName, number>>>();

  for (const l of logs) {
    const addr = lc(l.address);
    const v = byVault.get(addr);
    if (v) {
      const ev = tryDecode(mandateVaultAbi, l);
      if (!ev) continue;
      if (ev.eventName === "PolicyViolationRejected") {
        const a = ev.args as unknown as RejArgs;
        const reason = REASONS[Number(a.reason)] ?? "BAD_ACTION";
        bump(rejections, addr, reason);
        verdicts.push({
          ...(await base(source, l, v)),
          approved: false,
          reason,
          tick: Number(a.tick),
          prevClose: Number(a.prevClose),
          ema: Number(a.ema),
          navTick: Number(a.navTick),
          bandLo: Number(a.bandLo),
          bandHi: Number(a.bandHi),
        });
      } else if (ev.eventName === "ActiveSet") {
        const a = ev.args as unknown as ActiveArgs;
        accepted.set(addr, (accepted.get(addr) ?? 0) + 1);
        activeSets.push({ vault: addr, blockNumber: l.blockNumber });
        // in SHADOW a failing check is recorded by the hook's HookVerdict(false) in the same tx
        const shadowFail = v.mode === "SHADOW" ? findShadowFail(logs, l, v.vault) : undefined;
        verdicts.push({
          ...(await base(source, l, v)),
          approved: !shadowFail,
          reason: shadowFail,
          tick: Number(a.tick),
          prevClose: Number(a.prevClose),
          ema: Number(a.ema),
          navTick: Number(a.navTick),
          range: { tickLower: Number(a.L), tickUpper: Number(a.U), liquidity: a.liq.toString() },
        });
        if (shadowFail) bump(rejections, addr, shadowFail);
      } else if (ev.eventName === "Migrated") {
        migratedAt.set(addr, l.blockNumber);
      }
    } else if (addr === lc(meta.poolManager)) {
      const ev = tryDecode(iPoolManagerAbi, l);
      if (ev?.eventName === "Swap") {
        const a = ev.args as unknown as { id: Hex; tick: number };
        swaps.push({ poolId: a.id, blockNumber: l.blockNumber, tick: Number(a.tick) });
      }
    }
  }

  const timestamps = new Map<bigint, number>();
  for (const s of swaps) timestamps.set(s.blockNumber, await source.getBlockTimestamp(s.blockNumber));
  for (const a of activeSets) timestamps.set(a.blockNumber, await source.getBlockTimestamp(a.blockNumber));

  const kpis = vaults.map((v) =>
    kpiFor(v, frames, accepted, rejections, migratedAt, activeSets, swaps, timestamps, horizon),
  );
  const leaderboard = rank(kpis.filter((k) => k.mode === "ENFORCE"));
  const shadow = rank(kpis.filter((k) => k.mode === "SHADOW"));
  const blocked = blockedSummary(meta, kpis, frames);
  return { leaderboard, shadow, verdicts, blocked };
}

// ------------------------------------------------------------------ KPIs

function kpiFor(
  v: VaultRef,
  frames: Frame[],
  accepted: Map<string, number>,
  rejections: Map<string, Partial<Record<ReasonName, number>>>,
  migratedAt: Map<string, bigint>,
  activeSets: { vault: string; blockNumber: bigint }[],
  swaps: { poolId: Hex; blockNumber: bigint; tick: number }[],
  timestamps: Map<bigint, number>,
  horizon: number,
): AllocatorKpi {
  const key = lc(v.vault);
  const mig = migratedAt.get(key);
  const series = frames
    .map((f) => ({ f, h: f.vaults.find((x) => lc(x.vault) === key) }))
    .filter((x): x is { f: Frame; h: VaultHoldings } => !!x.h)
    .filter((x) => mig === undefined || BigInt(x.f.blockNumber) < mig);

  const pool = (f: Frame) => (v.mode === "ENFORCE" ? f.enforce : f.shadow);
  const inBand = series.filter(
    ({ f, h }) => BigInt(h.activeLiquidity) > 0n && h.activeL <= pool(f).tick && pool(f).tick < h.activeU,
  ).length;

  const first = series[0];
  const last = series[series.length - 1];
  const valueStart = first ? BigInt(first.h.valueAtNav) : 0n;
  const valueEnd = last ? BigInt(last.h.valueAtNav) : 0n;

  let depth10 = 0n;
  let depth25 = 0n;
  let effSpreadBps = 0;
  if (last) {
    const p = pool(last.f);
    depth10 = depthWithin(last.h, p.ema, 10, p.navTick);
    depth25 = depthWithin(last.h, p.ema, 25, p.navTick);
    if (BigInt(last.h.activeLiquidity) > 0n) {
      const mid = (last.h.activeL + last.h.activeU) / 2;
      effSpreadBps = Math.round((last.h.activeU - last.h.activeL) / 2 + Math.abs(mid - p.ema));
    }
  }

  // settled markout per accepted rebalance
  let markout = 0n;
  for (const a of activeSets.filter((x) => x.vault === key)) {
    const t0 = timestamps.get(a.blockNumber) ?? 0;
    const pre = [...series].reverse().find((s) => BigInt(s.f.blockNumber) < a.blockNumber) ?? series[0];
    const post = series.find((s) => s.f.timestamp >= t0 + horizon) ?? last;
    if (!pre || !post) continue;
    const d0 = BigInt(post.h.token0) - BigInt(pre.h.token0);
    const d1 = BigInt(post.h.token1) - BigInt(pre.h.token1);
    const twapTick = twap(swaps.filter((s) => s.poolId.toLowerCase() === v.poolId.toLowerCase()), timestamps, t0, t0 + horizon, pool(pre.f).tick);
    const atTwap = d1 + toToken1(sqrtPriceAtTick(twapTick), d0);
    const atNav = d1 + toToken1(sqrtPriceAtTick(pool(post.f).navTick), d0);
    markout += atTwap < atNav ? atTwap : atNav;
  }

  const rej = rejections.get(key) ?? {};
  const rejectionsTotal = Object.values(rej).reduce((s, n) => s + (n ?? 0), 0);
  const pnl = valueEnd - valueStart;
  return {
    address: v.address,
    label: v.label,
    mode: v.mode,
    vault: v.vault,
    accepted: accepted.get(key) ?? 0,
    rejections: rej,
    rejectionsTotal,
    timeInBandPct: series.length ? Math.round((1000 * inBand) / series.length) / 10 : 0,
    depth10: depth10.toString(),
    depth25: depth25.toString(),
    effSpreadBps,
    settledMarkout: markout.toString(),
    valueStart: valueStart.toString(),
    valueEnd: valueEnd.toString(),
    pnl: pnl.toString(),
    score: Number(pnl) / 1e18 - rejectionsTotal * 1e-6,
  };
}

function rank(k: AllocatorKpi[]): AllocatorKpi[] {
  return [...k].sort((a, b) => b.score - a.score);
}

function blockedSummary(meta: RunMeta, kpis: AllocatorKpi[], frames: Frame[]): BlockedSummary {
  const nav = frames.length ? BigInt(frames[frames.length - 1].navRate) : 10n ** 18n;
  const perAllocator = meta.allocators.map((a) => {
    const e = kpis.find((k) => k.mode === "ENFORCE" && lc(k.vault) === lc(a.enforceVault));
    const s = kpis.find((k) => k.mode === "SHADOW" && lc(k.vault) === lc(a.shadowVault));
    const saved = BigInt(e?.pnl ?? "0") - BigInt(s?.pnl ?? "0");
    return {
      label: a.label,
      enforceVault: a.enforceVault,
      shadowVault: a.shadowVault,
      savedToken1Wei: saved.toString(),
      savedUsd: usd(saved, nav),
    };
  });
  const total = perAllocator.reduce((s, p) => s + BigInt(p.savedToken1Wei), 0n);
  return { totalToken1Wei: total.toString(), totalUsd: usd(total, nav), perAllocator };
}

/** token1 (sUSDe) wei -> USD via NAV (USDe ~= 1 USD). */
export function usd(token1Wei: bigint, navRate: bigint): number {
  return Number((token1Wei * navRate) / 10n ** 18n) / 1e18;
}

/** Own liquidity value (token1 at NAV) inside [center - w, center + w]. */
function depthWithin(h: VaultHoldings, center: number, w: number, navTick: number): bigint {
  const lo = center - w;
  const hi = center + w;
  const sp = sqrtPriceAtTick(center);
  const sNav = sqrtPriceAtTick(navTick);
  let v = 0n;
  for (const [liq, l, u] of [
    [BigInt(h.baseLiquidity), h.baseL, h.baseU],
    [BigInt(h.activeLiquidity), h.activeL, h.activeU],
  ] as [bigint, number, number][]) {
    if (liq === 0n || l >= u) continue;
    const cl = Math.max(l, lo);
    const cu = Math.min(u, hi);
    if (cl >= cu) continue;
    const [a0, a1] = amountsForLiquidity(sp, liq, cl, cu);
    v += a1 + toToken1(sNav, a0);
  }
  return v;
}

/** Time-weighted average tick from Swap logs in [t0, t1]; falls back to `fallback` with no swaps. */
function twap(
  swaps: { blockNumber: bigint; tick: number }[],
  ts: Map<bigint, number>,
  t0: number,
  t1: number,
  fallback: number,
): number {
  const pts = swaps
    .map((s) => ({ t: ts.get(s.blockNumber) ?? 0, tick: s.tick }))
    .filter((p) => p.t <= t1)
    .sort((a, b) => a.t - b.t);
  let cur = fallback;
  for (const p of pts) if (p.t <= t0) cur = p.tick;
  let acc = 0;
  let last = t0;
  for (const p of pts.filter((p) => p.t > t0)) {
    acc += cur * (p.t - last);
    last = p.t;
    cur = p.tick;
  }
  acc += cur * (t1 - last);
  return t1 > t0 ? Math.round(acc / (t1 - t0)) : cur;
}

// ------------------------------------------------------------------ decoding

interface RejArgs {
  reason: number;
  tick: number;
  prevClose: number;
  ema: number;
  navTick: number;
  bandLo: number;
  bandHi: number;
}
interface ActiveArgs {
  L: number;
  U: number;
  liq: bigint;
  tick: number;
  prevClose: number;
  ema: number;
  navTick: number;
}

function tryDecode(abi: Abi, l: ChainLog) {
  try {
    return decodeEventLog({ abi, data: l.data, topics: l.topics as [Hex, ...Hex[]] });
  } catch {
    return undefined;
  }
}

function findShadowFail(logs: ChainLog[], at: ChainLog, vault: Address): ReasonName | undefined {
  for (const l of logs) {
    if (l.transactionHash !== at.transactionHash) continue;
    const ev = tryDecode(substrateMandateHookAbi, l);
    if (ev?.eventName !== "HookVerdict") continue;
    const a = ev.args as unknown as { vault: Address; approved: boolean; reason: number };
    if (lc(a.vault) === lc(vault) && !a.approved) return REASONS[Number(a.reason)];
  }
  return undefined;
}

async function base(source: LogSource, l: ChainLog, v: VaultRef) {
  return {
    blockNumber: l.blockNumber.toString(),
    timestamp: await source.getBlockTimestamp(l.blockNumber),
    txHash: l.transactionHash,
    vault: v.vault,
    allocatorLabel: v.label,
    mode: v.mode,
  };
}

function bump(m: Map<string, Partial<Record<ReasonName, number>>>, k: string, r: ReasonName) {
  const o = m.get(k) ?? {};
  o[r] = (o[r] ?? 0) + 1;
  m.set(k, o);
}

export { Q96 };
