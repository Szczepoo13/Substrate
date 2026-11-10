import type { Address, Hex } from "viem";
import type { Mode, ReasonName } from "./types.ts";

/** One hook decision, decoded from HookVerdict (hook) or PolicyViolationRejected / ActiveSet (vault). */
export interface Verdict {
  blockNumber: string;
  timestamp: number;
  txHash: Hex;
  vault: Address;
  allocatorLabel: string;
  mode: Mode;
  approved: boolean;
  reason?: ReasonName;
  tick: number;
  prevClose: number;
  ema: number;
  navTick: number;
  bandLo?: number;
  bandHi?: number;
  /** which vault path was refused: an allocator's setActive or a rebaseBase (owner, allocator, public / Reactive) */
  action?: "REBALANCE" | "REBASE";
  /** what the allocator asked for, when known (ActiveSet / plan in the same tx) */
  range?: { tickLower: number; tickUpper: number; liquidity: string };
}

/**
 * All money values are USD in 18-decimal wei: USDe counts 1:1, sUSDe is valued at the frame's NAV.
 * PnL is chained frame to frame and SKIPS steps with a deposit / withdrawal / migration of that vault,
 * so moving capital in or out is not profit.
 */
export interface AllocatorKpi {
  address: Address;
  label: string;
  mode: Mode;
  vault: Address;
  accepted: number;
  rejections: Partial<Record<ReasonName, number>>;
  rejectionsTotal: number;
  /** % of recorded frames where the active range contained the pool tick */
  timeInBandPct: number;
  /** own liquidity value within +-10 / +-25 bps of the price memory, USD wei (last frame) */
  depth10: string;
  depth25: string;
  /** half-width of the active range plus its offset from the price memory, bps (last active) */
  effSpreadBps: number;
  /** settled markout: inventory change from each accepted rebalance, valued at the worse of an off-chain TWAP and NAV, USD wei */
  settledMarkout: string;
  valueStart: string;
  valueEnd: string;
  /** flow-adjusted PnL, USD wei */
  pnl: string;
  /** rank by score (higher is better): pnl, then fewer rejections */
  score: number;
}

/** One rejected move and what it would have cost: same allocator, ENFORCE vs SHADOW, from calm price to calm price. */
export interface BlockedIncident {
  label: string;
  reason: ReasonName;
  /** manipulation: a price/oracle check stopped the move; policy: a sizing/shape rule (WIDTH, RATIO, COOLDOWN, CAP, ...) */
  kind: "manipulation" | "policy";
  rejectedAtBlock: string;
  startBlock: string;
  endBlock: string;
  /** (value change of the ENFORCE vault) - (value change of the SHADOW vault) over the window, USD wei */
  savedUsdWei: string;
  savedUsd: number;
}

export interface BlockedSummary {
  /** the measured "$ blocked": sum of savings over MANIPULATION incidents, USD wei */
  totalUsdWei: string;
  totalUsd: number;
  /** sum over POLICY incidents (usually negative: fees the SHADOW twin earned on moves the rules refused) */
  policyCostUsd: number;
  incidents: BlockedIncident[];
  perAllocator: { label: string; enforceVault: Address; shadowVault: Address; savedUsdWei: string; savedUsd: number }[];
  /** whole-run flow-adjusted PnL(ENFORCE) - PnL(SHADOW): includes fees the SHADOW twin earned on moves the hook blocked */
  netRunDifferenceUsd: number;
}

export interface Report {
  leaderboard: AllocatorKpi[]; // ENFORCE vaults, best first
  shadow: AllocatorKpi[];
  verdicts: Verdict[]; // chronological
  blocked: BlockedSummary;
}
