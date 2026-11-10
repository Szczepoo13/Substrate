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
  /** what the allocator asked for, when known (ActiveSet / plan in the same tx) */
  range?: { tickLower: number; tickUpper: number; liquidity: string };
}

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
  /** own liquidity depth within +-10 / +-25 bps of the price memory, token1 wei (last frame) */
  depth10: string;
  depth25: string;
  /** half-width of the active range around the price memory, bps (last active) */
  effSpreadBps: number;
  /** settled markout: inventory change from rebalances valued at the worse of an off-chain TWAP and NAV, token1 wei */
  settledMarkout: string;
  valueStart: string;
  valueEnd: string;
  pnl: string;
  /** rank by score (higher is better): pnl, then fewer rejections */
  score: number;
}

export interface BlockedSummary {
  /** realised value(ENFORCE) - realised value(SHADOW), same script, same start, token1 wei (positive = saved) */
  totalToken1Wei: string;
  /** same, converted to USD at NAV (USDe ~= 1 USD) */
  totalUsd: number;
  perAllocator: { label: string; enforceVault: Address; shadowVault: Address; savedToken1Wei: string; savedUsd: number }[];
}

export interface Report {
  leaderboard: AllocatorKpi[]; // ENFORCE vaults, best first
  shadow: AllocatorKpi[];
  verdicts: Verdict[]; // chronological
  blocked: BlockedSummary;
}
