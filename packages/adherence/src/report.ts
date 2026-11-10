import { decodeEventLog, type Abi, type Address, type Hex } from "viem";
import { iPoolManagerAbi, mandateVaultAbi, substrateMandateHookAbi } from "@substrate/abi";
import type { ChainLog, Frame, LogSource, Mode, ReasonName, RunMeta, VaultHoldings } from "./types.ts";
import { REASONS } from "./types.ts";
import type { AllocatorKpi, BlockedIncident, BlockedSummary, Report, Verdict } from "./report-types.ts";
import { amountsForLiquidity, sqrtPriceAtTick, toToken0, toToken1, Q96 } from "./math.ts";

export interface ReportOptions {
  /** settled-markout horizon in seconds (demo T <= 2h) */
  markoutHorizonSec?: number;
  /**
   * First block to read logs from. Pass it with a LIVE source on a fork (the PoolManager carries all of mainnet's
   * history); a JsonLogSource already holds only the run's logs, so leave it unset there.
   */
  fromBlock?: bigint;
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
    fromBlock: opts.fromBlock,
  });
  logs.sort((a, b) => (a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1));
  const ourPools = new Set([meta.enforcePoolId.toLowerCase(), meta.shadowPoolId.toLowerCase()]);

  // SHADOW "would have rejected": HookVerdict(false) from the shadow hook, indexed once by tx + vault
  const shadowFails = new Map<string, ReasonName>();
  for (const l of logs) {
    if (lc(l.address) !== lc(meta.shadowHook)) continue;
    const ev = tryDecode(substrateMandateHookAbi, l);
    if (ev?.eventName !== "HookVerdict") continue;
    const a = ev.args as unknown as { vault: Address; approved: boolean; reason: number };
    const k = `${l.transactionHash}:${lc(a.vault)}`;
    if (!a.approved && !shadowFails.has(k)) shadowFails.set(k, REASONS[Number(a.reason)] ?? "BAD_ACTION");
  }

  // timestamps only for blocks we read them for (vault events and our pools' swaps), at most 16 requests at a time
  const tsCache = new Map<bigint, number>();
  const blocksNeeded = [
    ...new Set(
      logs
        .filter((l) => byVault.has(lc(l.address)) || (lc(l.address) === lc(meta.poolManager) && ourPools.has((l.topics[1] ?? "").toLowerCase())))
        .map((l) => l.blockNumber),
    ),
  ];
  for (let i = 0; i < blocksNeeded.length; i += 16) {
    const chunk = blocksNeeded.slice(i, i + 16);
    const got = await Promise.all(chunk.map((b) => source.getBlockTimestamp(b)));
    chunk.forEach((b, j) => tsCache.set(b, got[j]));
  }
  const base = (l: ChainLog, v: VaultRef) => ({
    blockNumber: l.blockNumber.toString(),
    timestamp: tsCache.get(l.blockNumber) ?? 0,
    txHash: l.transactionHash,
    vault: v.vault,
    allocatorLabel: v.label,
    mode: v.mode,
  });

  const verdicts: Verdict[] = [];
  const swaps: { poolId: Hex; blockNumber: bigint; tick: number }[] = [];
  const activeSets: { vault: string; blockNumber: bigint }[] = [];
  const migratedAt = new Map<string, bigint>();
  const flowBlocks = new Map<string, bigint[]>();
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
        // a refused rebaseBase (often a public / Reactive trigger) isn't the allocator's move: don't score it
        if (Number(a.action) !== 2) bump(rejections, addr, reason);
        verdicts.push({
          ...base(l, v),
          approved: false,
          reason,
          tick: Number(a.tick),
          prevClose: Number(a.prevClose),
          ema: Number(a.ema),
          navTick: Number(a.navTick),
          bandLo: Number(a.bandLo),
          bandHi: Number(a.bandHi),
          action: Number(a.action) === 2 ? "REBASE" : "REBALANCE",
        });
      } else if (ev.eventName === "ActiveSet") {
        const a = ev.args as unknown as ActiveArgs;
        accepted.set(addr, (accepted.get(addr) ?? 0) + 1);
        activeSets.push({ vault: addr, blockNumber: l.blockNumber });
        // in SHADOW a failing check is recorded by the hook's HookVerdict(false) in the same tx
        const shadowFail = v.mode === "SHADOW" ? shadowFails.get(`${l.transactionHash}:${addr}`) : undefined;
        verdicts.push({
          ...base(l, v),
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
        flowBlocks.set(addr, [...(flowBlocks.get(addr) ?? []), l.blockNumber]);
      } else if (ev.eventName === "Deposited" || ev.eventName === "Withdrawn" || ev.eventName === "MigrationReceived") {
        flowBlocks.set(addr, [...(flowBlocks.get(addr) ?? []), l.blockNumber]);
      }
    } else if (addr === lc(meta.poolManager)) {
      const ev = tryDecode(iPoolManagerAbi, l);
      if (ev?.eventName === "Swap") {
        const a = ev.args as unknown as { id: Hex; tick: number };
        if (ourPools.has(a.id.toLowerCase())) swaps.push({ poolId: a.id, blockNumber: l.blockNumber, tick: Number(a.tick) });
      }
    }
  }


  const assetIs0 = meta.usde.toLowerCase() < meta.susde.toLowerCase();
  const kpis = vaults.map((v) =>
    kpiFor(v, frames, accepted, rejections, flowBlocks, activeSets, swaps, tsCache, horizon, assetIs0),
  );
  const leaderboard = rank(kpis.filter((k) => k.mode === "ENFORCE"));
  const shadow = rank(kpis.filter((k) => k.mode === "SHADOW"));
  const blocked = blockedSummary(meta, kpis, frames, verdicts, flowBlocks, assetIs0);
  return { leaderboard, shadow, verdicts, blocked };
}

// ------------------------------------------------------------------ KPIs

/** USD value (18-dec wei) of a holding: the asset token counts 1:1, the yield token at the frame's NAV. */
export function usdValue(h: VaultHoldings, navRate: bigint, assetIs0 = true): bigint {
  const asset = BigInt(assetIs0 ? h.token0 : h.token1);
  const yieldAmt = BigInt(assetIs0 ? h.token1 : h.token0);
  return asset + (yieldAmt * navRate) / 10n ** 18n;
}

interface Point {
  f: Frame;
  h: VaultHoldings;
  v: bigint;
}

function seriesFor(frames: Frame[], vault: string, assetIs0: boolean): Point[] {
  const out: Point[] = [];
  for (const f of frames) {
    const h = f.vaults.find((x) => lc(x.vault) === vault);
    if (h) out.push({ f, h, v: usdValue(h, BigInt(f.navRate), assetIs0) });
  }
  return out;
}

/** Sum of value changes between consecutive points, skipping steps that contain a capital flow of this vault. */
function chainedPnl(pts: Point[], flows: bigint[], from = 0, to = pts.length - 1): bigint {
  let pnl = 0n;
  for (let i = from + 1; i <= to; i++) {
    const a = BigInt(pts[i - 1].f.blockNumber);
    const b = BigInt(pts[i].f.blockNumber);
    if (flows.some((x) => x > a && x <= b)) continue;
    pnl += pts[i].v - pts[i - 1].v;
  }
  return pnl;
}

function kpiFor(
  v: VaultRef,
  frames: Frame[],
  accepted: Map<string, number>,
  rejections: Map<string, Partial<Record<ReasonName, number>>>,
  flowBlocks: Map<string, bigint[]>,
  activeSets: { vault: string; blockNumber: bigint }[],
  swaps: { poolId: Hex; blockNumber: bigint; tick: number }[],
  timestamps: Map<bigint, number>,
  horizon: number,
  assetIs0: boolean,
): AllocatorKpi {
  const key = lc(v.vault);
  const series = seriesFor(frames, key, assetIs0);
  const flows = flowBlocks.get(key) ?? [];
  const pool = (f: Frame) => (v.mode === "ENFORCE" ? f.enforce : f.shadow);
  const inBand = series.filter(
    ({ f, h }) => BigInt(h.activeLiquidity) > 0n && h.activeL <= pool(f).tick && pool(f).tick < h.activeU,
  ).length;

  const first = series[0];
  const last = series[series.length - 1];

  let depth10 = 0n;
  let depth25 = 0n;
  let effSpreadBps = 0;
  if (last) {
    const p = pool(last.f);
    const nav = BigInt(last.f.navRate);
    depth10 = depthWithin(last.h, p.ema, 10, nav, assetIs0);
    depth25 = depthWithin(last.h, p.ema, 25, nav, assetIs0);
    if (BigInt(last.h.activeLiquidity) > 0n) {
      const mid = (last.h.activeL + last.h.activeU) / 2;
      effSpreadBps = Math.round((last.h.activeU - last.h.activeL) / 2 + Math.abs(mid - p.ema));
    }
  }

  // settled markout per accepted rebalance: inventory change valued at the worse of TWAP and NAV
  let markout = 0n;
  for (const a of activeSets.filter((x) => x.vault === key)) {
    const t0 = timestamps.get(a.blockNumber) ?? 0;
    const pre = [...series].reverse().find((s) => BigInt(s.f.blockNumber) < a.blockNumber) ?? series[0];
    const post = series.find((s) => s.f.timestamp >= t0 + horizon) ?? last;
    if (!pre || !post) continue;
    if (flows.some((x) => x > BigInt(pre.f.blockNumber) && x <= BigInt(post.f.blockNumber))) continue;
    const d0 = BigInt(post.h.token0) - BigInt(pre.h.token0);
    const d1 = BigInt(post.h.token1) - BigInt(pre.h.token1);
    const twapTick = twap(
      swaps.filter((s) => s.poolId.toLowerCase() === v.poolId.toLowerCase()),
      timestamps,
      t0,
      t0 + horizon,
      pool(pre.f).tick,
    );
    // pool price = token1 per token0; express both deltas in the asset (USD)
    const sp = sqrtPriceAtTick(twapTick);
    const atTwap = assetIs0 ? d0 + toToken0(sp, d1) : d1 + toToken1(sp, d0);
    const nav = BigInt(post.f.navRate);
    const atNav = assetIs0 ? d0 + (d1 * nav) / 10n ** 18n : d1 + (d0 * nav) / 10n ** 18n;
    markout += atTwap < atNav ? atTwap : atNav;
  }

  const rej = rejections.get(key) ?? {};
  const rejectionsTotal = Object.values(rej).reduce((s, n) => s + (n ?? 0), 0);
  const pnl = series.length ? chainedPnl(series, flows) : 0n;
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
    valueStart: (first?.v ?? 0n).toString(),
    valueEnd: (last?.v ?? 0n).toString(),
    pnl: pnl.toString(),
    score: Number(pnl) / 1e18 - rejectionsTotal * 1e-6,
  };
}

function rank(k: AllocatorKpi[]): AllocatorKpi[] {
  return [...k].sort((a, b) => b.score - a.score);
}

/**
 * "$ blocked" per ENFORCE rejection: the same allocator's ENFORCE and SHADOW vaults from the last calm frame before
 * the rejection (price within 2 ticks of NAV) to the first calm frame after it; saved = dENFORCE - dSHADOW.
 */
function blockedSummary(
  meta: RunMeta,
  kpis: AllocatorKpi[],
  frames: Frame[],
  verdicts: Verdict[],
  flowBlocks: Map<string, bigint[]>,
  assetIs0: boolean,
): BlockedSummary {
  const calm = (f: Frame) => Math.abs(f.enforce.tick - f.enforce.navTick) <= 2;
  const incidents: BlockedIncident[] = [];
  const covered = new Map<string, number>(); // allocator -> last frame index already counted
  for (const v of verdicts) {
    // "$ blocked" is about allocator moves; a refused rebase (e.g. a Reactive trigger while the memory catches up) isn't one
    if (v.mode !== "ENFORCE" || v.approved || v.action === "REBASE") continue;
    const a = meta.allocators.find((x) => lc(x.enforceVault) === lc(v.vault));
    if (!a) continue;
    const b = BigInt(v.blockNumber);
    let s = -1;
    for (let i = frames.length - 1; i >= 0; i--) {
      if (BigInt(frames[i].blockNumber) < b && calm(frames[i])) {
        s = i;
        break;
      }
    }
    let e = -1;
    for (let i = 0; i < frames.length; i++) {
      if (BigInt(frames[i].blockNumber) >= b && calm(frames[i])) {
        e = i;
        break;
      }
    }
    if (s < 0 || e < 0 || e <= s) continue;
    const prevEnd = covered.get(a.label) ?? -1;
    if (s < prevEnd) s = prevEnd; // never count the same frames twice for one allocator
    if (e <= s) continue;
    covered.set(a.label, e);
    // a deposit / withdrawal / migration in the window makes the twins incomparable (different size): skip it
    const wFrom = BigInt(frames[s].blockNumber);
    const wTo = BigInt(frames[e].blockNumber);
    const flowIn = (vault: string) => (flowBlocks.get(lc(vault)) ?? []).some((x) => x > wFrom && x <= wTo);
    if (flowIn(a.enforceVault) || flowIn(a.shadowVault)) continue;
    const window = frames.slice(s, e + 1);
    const eS = seriesFor(window, lc(a.enforceVault), assetIs0);
    const sS = seriesFor(window, lc(a.shadowVault), assetIs0);
    const saved = chainedPnl(eS, []) - chainedPnl(sS, []); // windows with flows were skipped above
    const reason = v.reason ?? "BAD_ACTION";
    incidents.push({
      label: a.label,
      reason,
      kind: MANIPULATION.has(reason) ? "manipulation" : "policy",
      rejectedAtBlock: v.blockNumber,
      startBlock: frames[s].blockNumber,
      endBlock: frames[e].blockNumber,
      savedUsdWei: saved.toString(),
      savedUsd: Number(saved) / 1e18,
    });
  }
  const manip = incidents.filter((i) => i.kind === "manipulation");
  const perAllocator = meta.allocators.map((a) => {
    const sum = manip.filter((i) => i.label === a.label).reduce((x, i) => x + BigInt(i.savedUsdWei), 0n);
    return { label: a.label, enforceVault: a.enforceVault, shadowVault: a.shadowVault, savedUsdWei: sum.toString(), savedUsd: Number(sum) / 1e18 };
  });
  const total = manip.reduce((x, i) => x + BigInt(i.savedUsdWei), 0n);
  const policyCostUsd = incidents.filter((i) => i.kind === "policy").reduce((x, i) => x + i.savedUsd, 0);
  const net = meta.allocators.reduce((x, a) => {
    const e = kpis.find((k) => k.mode === "ENFORCE" && lc(k.vault) === lc(a.enforceVault));
    const sh = kpis.find((k) => k.mode === "SHADOW" && lc(k.vault) === lc(a.shadowVault));
    return x + BigInt(e?.pnl ?? "0") - BigInt(sh?.pnl ?? "0");
  }, 0n);
  return {
    totalUsdWei: total.toString(),
    totalUsd: Number(total) / 1e18,
    policyCostUsd,
    incidents,
    perAllocator,
    netRunDifferenceUsd: Number(net) / 1e18,
  };
}

/** Rejections caused by the price/oracle checks: these are the moves a manipulator wants. */
const MANIPULATION = new Set<ReasonName>(["ORACLE_STALE", "OUT_OF_BAND", "EXEC_DEVIATION", "INTRA_BLOCK", "NOT_CONTAINED"]);

/** Own liquidity value (USD wei at NAV) inside [center - w, center + w]. */
function depthWithin(h: VaultHoldings, center: number, w: number, nav: bigint, assetIs0: boolean): bigint {
  const lo = center - w;
  const hi = center + w;
  const sp = sqrtPriceAtTick(center);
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
    v += assetIs0 ? a0 + (a1 * nav) / 10n ** 18n : a1 + (a0 * nav) / 10n ** 18n;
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
  action: number;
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


function bump(m: Map<string, Partial<Record<ReasonName, number>>>, k: string, r: ReasonName) {
  const o = m.get(k) ?? {};
  o[r] = (o[r] ?? 0) + 1;
  m.set(k, o);
}

export { Q96 };
