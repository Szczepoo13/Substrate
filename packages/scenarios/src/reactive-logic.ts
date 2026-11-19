/**
 * Pure decision logic of SubstrateReactive.react(), shared by the fork stand-in (reactive-sim.ts) and its tests.
 * Mirrors the Solidity contract: NavPosted -> relay + remember rate; BaseRebased -> reset debounce; Swap of a watched
 * pool with |tick - navTick(lastRate)| <= maxPublicRebaseNavBps -> trigger each vault at most once per debounce window.
 */
import { navTickExact } from "@substrate/adherence";

export type ReactiveEvent =
  | { kind: "nav"; block: bigint; idx: number; rate: bigint; ts: bigint }
  | { kind: "rebased"; block: bigint; idx: number; vault: string }
  | { kind: "swap"; block: bigint; idx: number; poolId: string; tick: number };

export type ReactiveCallback = { kind: "receiveRate"; rate: bigint; ts: bigint } | { kind: "trigger"; vault: string };

export interface ReactiveParams {
  /** poolId (lowercase) -> vaults (lowercase) watched in that pool */
  pools: Map<string, string[]>;
  maxPublicRebaseNavBps: number;
  yieldIsCurrency1: boolean;
  debounceBlocks: bigint;
  /** growth cap of the destination oracle (1e18 = 100% per day) */
  capPerDay: bigint;
}

export class ReactiveLogic {
  lastTrigger = new Map<string, bigint>();
  constructor(
    private p: ReactiveParams,
    public lastRate: bigint,
    public lastRateTs: bigint,
  ) {}

  /** What ReactiveNavOracle.receiveRate will store (SubstrateReactive.cappedRate). */
  cappedRate(raw: bigint, ts: bigint): bigint {
    if (ts <= this.lastRateTs || raw < 10n ** 9n || raw > 10n ** 27n) return this.lastRate;
    let elapsed = ts - this.lastRateTs;
    if (elapsed > 86_400n) elapsed = 86_400n;
    const maxRate = (this.lastRate * (10n ** 18n + (this.p.capPerDay * elapsed) / 86_400n)) / 10n ** 18n;
    return raw > maxRate ? maxRate : raw;
  }

  /** Events must be fed in chain order; use `sortEvents` first. */
  apply(e: ReactiveEvent): ReactiveCallback[] {
    if (e.kind === "nav") {
      // a post the oracle would ignore is neither tracked nor relayed (every callback is paid for)
      if (e.ts <= this.lastRateTs || e.rate < 10n ** 9n || e.rate > 10n ** 27n) return [];
      this.lastRate = this.cappedRate(e.rate, e.ts);
      this.lastRateTs = e.ts;
      return [{ kind: "receiveRate", rate: e.rate, ts: e.ts }];
    }
    if (e.kind === "rebased") {
      if ([...this.p.pools.values()].some((vs) => vs.includes(e.vault))) this.lastTrigger.set(e.vault, e.block);
      return [];
    }
    const vaults = this.p.pools.get(e.poolId.toLowerCase());
    if (!vaults || this.lastRate === 0n) return [];
    const navTick = navTickExact(this.lastRate, this.p.yieldIsCurrency1);
    if (Math.abs(e.tick - navTick) > this.p.maxPublicRebaseNavBps) return [];
    const out: ReactiveCallback[] = [];
    for (const v of vaults) {
      const last = this.lastTrigger.get(v);
      if (last !== undefined && e.block < last + this.p.debounceBlocks) continue;
      this.lastTrigger.set(v, e.block);
      out.push({ kind: "trigger", vault: v });
    }
    return out;
  }
}

export function sortEvents<T extends { block: bigint; idx: number }>(evs: T[]): T[] {
  return [...evs].sort((x, y) => (x.block === y.block ? x.idx - y.idx : x.block < y.block ? -1 : 1));
}
