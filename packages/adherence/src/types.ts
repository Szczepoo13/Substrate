import type { Address, Hex } from "viem";

/** A raw chain log. Everything downstream (KPIs, $ blocked, web) reads logs only through a LogSource. */
export interface ChainLog {
  address: Address;
  topics: Hex[];
  data: Hex;
  blockNumber: bigint;
  logIndex: number;
  transactionHash: Hex;
}

export interface LogFilter {
  address?: Address | Address[];
  fromBlock?: bigint;
  toBlock?: bigint;
}

export interface LogSource {
  getLogs(filter: LogFilter): Promise<ChainLog[]>;
  getBlockTimestamp(blockNumber: bigint): Promise<number>;
}

export type Mode = "ENFORCE" | "SHADOW";

export const REASONS = [
  "ORACLE_STALE",
  "OUT_OF_BAND",
  "EXEC_DEVIATION",
  "INTRA_BLOCK",
  "NOT_CONTAINED",
  "WIDTH",
  "COOLDOWN",
  "RATIO",
  "CAP",
  "RANGE_STACKED",
  "BASE_COVERAGE",
  "BAD_ACTION",
] as const;
export type ReasonName = (typeof REASONS)[number];

/** Static description of a deployment / recorded run. */
export interface RunMeta {
  chainId: number;
  poolManager: Address;
  factory: Address;
  enforceHook: Address;
  shadowHook: Address;
  oracle: Address;
  usde: Address;
  susde: Address;
  enforcePoolId: Hex;
  shadowPoolId: Hex;
  /** Label per allocator address, e.g. "range bot", "AI agent", "greedy MM". */
  allocators: { address: Address; label: string; enforceVault: Address; shadowVault: Address }[];
  createdAt: string;
  scenario: string;
}

/** Hook state for one pool at one block (what the chart and the verdict card show). */
export interface PoolState {
  tick: number;
  prevClose: number;
  ema: number;
  navTick: number;
  bandLo: number;
  bandHi: number;
  oracleFresh: boolean;
}

/** Token holdings of one vault (idle + both positions at the current price), as read on chain. */
export interface VaultHoldings {
  vault: Address;
  token0: string; // USDe, decimal string (wei)
  token1: string; // sUSDe, decimal string (wei)
  baseLiquidity: string;
  activeLiquidity: string;
  activeL: number;
  activeU: number;
  baseL: number;
  baseU: number;
  /** value in token1 wei at NAV, computed from the holdings above */
  valueAtNav: string;
}

/** One timeline frame, recorded after each scenario step. */
export interface Frame {
  step: number;
  blockNumber: string;
  timestamp: number;
  label: string;
  enforce: PoolState;
  shadow: PoolState;
  navRate: string; // asset per 1e18 yield token
  vaults: VaultHoldings[];
}

/** A whole recorded run: replayable without a node. bigints are serialised as decimal strings. */
export interface Recording {
  version: 1;
  /** first block of the run (logs are read from here); older recordings fall back to the first log's block */
  startBlock?: string;
  meta: RunMeta;
  frames: Frame[];
  logs: SerializedLog[];
  blocks: { number: string; timestamp: number }[];
  /** Agent transcripts for the AI-allocator scene. */
  agent: { step: number; news: string; plan: unknown; rationale: string; mode: "replay" | "live" }[];
}

export interface SerializedLog {
  address: Address;
  topics: Hex[];
  data: Hex;
  blockNumber: string;
  logIndex: number;
  transactionHash: Hex;
}
