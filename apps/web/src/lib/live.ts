import { useQuery } from "@tanstack/react-query";
import { useRef } from "react";
import { createPublicClient, defineChain, erc20Abi, http, numberToHex, type Address, type Hex, type PublicClient } from "viem";
import { mandateVaultAbi, navOracleAbi, substrateMandateHookAbi } from "@substrate/abi";
import { LiveLogSource, serializeLog } from "@adh/logsource.ts";
import { poolStateSlot, readPendingFees } from "@adh/fees.ts";
import type { Frame, PoolState, Recording, RunMeta, VaultHoldings } from "@adh/types.ts";
import { amountsAt } from "./tickmath";

const RPC = import.meta.env.VITE_RPC_URL ?? "http://127.0.0.1:8545";
const LABELS = ["range bot", "AI agent", "greedy MM"];

/** Local mainnet fork keeps chain id 1 (SPEC §3), but points at anvil. */
export const forkChain = defineChain({
  id: Number(import.meta.env.VITE_CHAIN_ID ?? 1),
  name: "Local fork",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
});

interface Deployments {
  chainId: number;
  poolManager: Address;
  factory: Address;
  enforceHook: Address;
  shadowHook: Address;
  oracle: Address;
  usde: Address;
  susde: Address;
  setup?: {
    enforcePoolId: Hex;
    shadowPoolId: Hex;
    allocators: Address[];
    enforceVaults: Address[];
    shadowVaults: Address[];
  };
}

async function loadMeta(): Promise<RunMeta> {
  const res = await fetch(`${import.meta.env.BASE_URL}deployments/local.json`, { cache: "no-store" });
  const d = (await res.json()) as Deployments;
  if (!d.setup) throw new Error("deployments/local.json has no .setup (run `make deploy`)");
  return {
    chainId: d.chainId,
    poolManager: d.poolManager,
    factory: d.factory,
    enforceHook: d.enforceHook,
    shadowHook: d.shadowHook,
    oracle: d.oracle,
    usde: d.usde,
    susde: d.susde,
    enforcePoolId: d.setup.enforcePoolId,
    shadowPoolId: d.setup.shadowPoolId,
    allocators: d.setup.allocators.map((a, i) => ({
      address: a,
      label: LABELS[i] ?? `allocator ${i + 1}`,
      enforceVault: d.setup!.enforceVaults[i],
      shadowVault: d.setup!.shadowVaults[i],
    })),
    createdAt: new Date().toISOString(),
    scenario: "live",
  };
}

async function readPool(c: PublicClient, hook: Address, id: Hex): Promise<PoolState> {
  const s = await c.readContract({ address: hook, abi: substrateMandateHookAbi, functionName: "snapshot", args: [id] });
  return {
    tick: Number(s.tick),
    prevClose: Number(s.prevClose),
    ema: Number(s.ema),
    navTick: Number(s.navTick),
    bandLo: Number(s.bandLo),
    bandHi: Number(s.bandHi),
    oracleFresh: s.oracleFresh,
  };
}

const keyCache = new Map<string, { c0: Address; c1: Address }>();
const EXTSLOAD_ABI = [
  { type: "function", name: "extsload", stateMutability: "view", inputs: [{ type: "bytes32" }], outputs: [{ type: "bytes32" }] },
] as const;

/** Live holdings in POOL order (currency0, currency1), valued in USD at NAV with float tick math (display only). */
async function readVault(c: PublicClient, meta: RunMeta, v: Address, pool: PoolState, poolId: Hex): Promise<VaultHoldings> {
  let k = keyCache.get(v.toLowerCase());
  if (!k) {
    const key = (await c.readContract({ address: v, abi: mandateVaultAbi, functionName: "poolKey" })) as {
      currency0: Address;
      currency1: Address;
    };
    k = { c0: key.currency0, c1: key.currency1 };
    keyCache.set(v.toLowerCase(), k);
  }
  const [b0, b1, pos, aL, aU, bL, bU] = await Promise.all([
    c.readContract({ address: k.c0, abi: erc20Abi, functionName: "balanceOf", args: [v] }),
    c.readContract({ address: k.c1, abi: erc20Abi, functionName: "balanceOf", args: [v] }),
    c.readContract({ address: v, abi: mandateVaultAbi, functionName: "positions" }),
    c.readContract({ address: v, abi: mandateVaultAbi, functionName: "activeL" }),
    c.readContract({ address: v, abi: mandateVaultAbi, functionName: "activeU" }),
    c.readContract({ address: v, abi: mandateVaultAbi, functionName: "baseL" }),
    c.readContract({ address: v, abi: mandateVaultAbi, functionName: "baseU" }),
  ]);
  const [baseLiq, activeLiq] = pos as readonly [bigint, bigint];
  const base = amountsAt(Number(baseLiq), Number(bL), Number(bU), pool.tick);
  const act = amountsAt(Number(activeLiq), Number(aL), Number(aU), pool.tick);
  // uncollected fees belong to the vault too (same reader as the recorder, so live == replay accounting)
  const st = BigInt(poolStateSlot(poolId));
  const read = async (slot: bigint) =>
    BigInt(
      (await c.readContract({ address: meta.poolManager, abi: EXTSLOAD_ABI, functionName: "extsload", args: [numberToHex(slot, { size: 32 })] })) as Hex,
    );
  const [[fb0, fb1], [fa0, fa1]] = await Promise.all([
    readPendingFees(read, st, v, Number(bL), Number(bU), 0n),
    readPendingFees(read, st, v, Number(aL), Number(aU), 1n),
  ]);
  const t0 = Number(b0) + base.a0 + act.a0 + Number(fb0 + fa0);
  const t1 = Number(b1) + base.a1 + act.a1 + Number(fb1 + fa1);
  // USD at NAV: the asset 1:1, the yield token at NAV (asset per yield token), whichever currency each one is
  const assetIs0 = k.c0.toLowerCase() === meta.usde.toLowerCase();
  const nav = assetIs0 ? Math.pow(1.0001, -pool.navTick) : Math.pow(1.0001, pool.navTick);
  const value = assetIs0 ? t0 + t1 * nav : t1 + t0 * nav;
  return {
    vault: v,
    token0: BigInt(Math.floor(t0)).toString(),
    token1: BigInt(Math.floor(t1)).toString(),
    baseLiquidity: baseLiq.toString(),
    activeLiquidity: activeLiq.toString(),
    activeL: Number(aL),
    activeU: Number(aU),
    baseL: Number(bL),
    baseU: Number(bU),
    valueAtNav: BigInt(Math.floor(value)).toString(),
  };
}

/** Where to start reading logs: VITE_FROM_BLOCK, else the anvil fork block (logs before it would be fetched from the
 *  remote RPC, which is slow), else the last 2000 blocks. */
async function firstBlock(c: PublicClient, bn: bigint): Promise<bigint> {
  const env = import.meta.env.VITE_FROM_BLOCK;
  if (env) return BigInt(env);
  try {
    const info = (await c.request({ method: "anvil_nodeInfo" } as never)) as { forkConfig?: { forkBlockNumber?: number } };
    const fb = info?.forkConfig?.forkBlockNumber;
    if (fb !== undefined && fb !== null) return BigInt(fb) + 1n;
  } catch {
    // not anvil
  }
  return bn > 2000n ? bn - 2000n : 0n;
}

/** Polls the node every block and grows a Recording in place, so live mode reuses every replay component. */
export function useLiveRecording(enabled: boolean) {
  const state = useRef<{
    rec?: Recording;
    client?: PublicClient;
    lastBlock?: bigint;
    fromBlock?: bigint;
    logsTo?: bigint; // logs are fetched incrementally: (logsTo, bn]
    step: number; // monotonic, survives the 600-frame window
  }>({ step: 0 });
  return useQuery({
    queryKey: ["live"],
    enabled,
    refetchInterval: 1500,
    queryFn: async (): Promise<Recording> => {
      const st = state.current;
      if (!st.client) st.client = createPublicClient({ chain: forkChain, transport: http(RPC) }) as PublicClient;
      const c = st.client;
      if (!st.rec) st.rec = { version: 1, meta: await loadMeta(), frames: [], logs: [], blocks: [], agent: [] };
      const rec = st.rec;
      const bn = await c.getBlockNumber({ cacheTime: 0 });
      if (st.lastBlock === bn && rec.frames.length) return { ...rec };
      if (st.fromBlock === undefined) st.fromBlock = await firstBlock(c, bn);
      const block = await c.getBlock({ blockNumber: bn });
      const m = rec.meta;
      const [enforce, shadow, rate] = await Promise.all([
        readPool(c, m.enforceHook, m.enforcePoolId),
        readPool(c, m.shadowHook, m.shadowPoolId),
        c.readContract({ address: m.oracle, abi: navOracleAbi, functionName: "rate" }),
      ]);
      const vaults = await Promise.all(
        m.allocators.flatMap((a) => [
          readVault(c, m, a.enforceVault, enforce, m.enforcePoolId),
          readVault(c, m, a.shadowVault, shadow, m.shadowPoolId),
        ]),
      );
      const frame: Frame = {
        step: st.step++,
        blockNumber: bn.toString(),
        timestamp: Number(block.timestamp),
        label: `block ${bn}`,
        enforce,
        shadow,
        navRate: (rate as bigint).toString(),
        vaults,
      };
      const addresses: Address[] = [
        m.factory,
        m.enforceHook,
        m.shadowHook,
        m.oracle,
        m.poolManager, // Swap logs feed the markout TWAP, as in the CLI
        ...m.allocators.flatMap((a) => [a.enforceVault, a.shadowVault]),
      ];
      const src = new LiveLogSource(c);
      const from = st.logsTo === undefined ? st.fromBlock : st.logsTo + 1n;
      const fresh = from <= bn ? await src.getLogs({ address: addresses, fromBlock: from, toBlock: bn }) : [];
      st.logsTo = bn;
      const known = new Set(rec.blocks.map((b) => b.number));
      const missing = [...new Set(fresh.map((l) => l.blockNumber))].filter((n) => !known.has(n.toString()) && n !== bn);
      const ts = await Promise.all(missing.map((n) => src.getBlockTimestamp(n)));
      missing.forEach((n, i) => rec.blocks.push({ number: n.toString(), timestamp: ts[i] }));
      if (!known.has(bn.toString())) rec.blocks.push({ number: bn.toString(), timestamp: Number(block.timestamp) });
      rec.logs = [...rec.logs, ...fresh.map(serializeLog)];
      rec.frames = [...rec.frames, frame].slice(-600);
      st.lastBlock = bn;
      return { ...rec };
    },
  });
}
