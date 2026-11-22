/**
 * Mainnet data for the Mandate Replay: a Uniswap v3 pool's Swap / Mint / Burn logs over a window, and the yield
 * token's NAV every ~6 h. Cached under data/cache/ (gitignored), so a replay can be rerun offline.
 *
 *   tsx src/lp-data.ts --pool 0x109830a1AAaD605BbF02a9dFA7B0B92EC2FB7dAa --nav wsteth --days 30
 *   LOGS_CHUNK=99 (drpc's free plan serves archive logs 100 blocks at a time), CONCURRENCY=3
 *
 * Block timestamps are approximated as 12 s per block back from a reference block (post-Merge slot time), as in
 * backtest.ts; documented in the replay's output.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, http, parseAbi, type Hex } from "viem";

export const TOPIC = {
  swap: "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67",
  mint: "0x7a53080ba414158be7ec69b987b5fb7d07dee101fe85488f0853ae16239d0bde",
  burn: "0x0c396cd989a39f4459b5fa1aed6a9a8dcdbc45908acfd67e028cd568da98982c",
} as const;

export interface RawLog {
  b: number; // block
  i: number; // log index
  tx: Hex;
  t: Hex[]; // topics
  d: Hex; // data
}

export interface PoolData {
  pool: Hex;
  nav: "wsteth" | "susde";
  fromBlock: number;
  toBlock: number;
  refBlock: number;
  refTs: number;
  logs: RawLog[];
  navs: { block: number; rate: string }[]; // rate: asset per 1e18 yield token (wei)
  /** the pool's token0 / token1 (older caches don't have them: read again) */
  token0?: Hex;
  token1?: Hex;
}

export const WSTETH = "0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0";
export const SUSDE = "0x9D39A5DE30e57443BfF2A8307A4256c8797A3497";

/** the pool's two tokens, so the yield token's side (and with it which way a discount moves the tick) is read, not assumed */
export async function poolTokens(pool: Hex, rpc: string): Promise<[Hex, Hex]> {
  const client = createPublicClient({ transport: http(rpc, { retryCount: 6, retryDelay: 2000, timeout: 60_000 }) });
  const abi = parseAbi(["function token0() view returns (address)", "function token1() view returns (address)"]);
  const [t0, t1] = await Promise.all([client.readContract({ address: pool, abi, functionName: "token0" }), client.readContract({ address: pool, abi, functionName: "token1" })]);
  return [t0 as Hex, t1 as Hex];
}
export const CACHE = new URL("../data/cache/", import.meta.url).pathname;

export function cacheFile(pool: string, nav: string, days: number): string {
  return `${CACHE}v3-${pool.toLowerCase()}-${nav}-${days}d.json`;
}

export async function fetchPoolData(pool: Hex, nav: "wsteth" | "susde", days: number, rpc: string): Promise<PoolData> {
  const chunk = Number(process.env.LOGS_CHUNK ?? "99");
  const conc = Number(process.env.CONCURRENCY ?? "3");
  const client = createPublicClient({ transport: http(rpc, { retryCount: 6, retryDelay: 2000, timeout: 60_000 }) });
  const head = await client.getBlock();
  const toBlock = Number(head.number) - 5;
  const fromBlock = toBlock - days * 7200;
  const refTs = Number(head.timestamp) - 5 * 12;

  const ranges: [number, number][] = [];
  for (let a = fromBlock; a <= toBlock; a += chunk + 1) ranges.push([a, Math.min(toBlock, a + chunk)]);
  const logs: RawLog[] = [];
  let done = 0;
  const work = async () => {
    for (;;) {
      const r = ranges.shift();
      if (!r) return;
      const got = (await client.request({
        method: "eth_getLogs",
        params: [{ address: pool, topics: [[TOPIC.swap, TOPIC.mint, TOPIC.burn]], fromBlock: `0x${r[0].toString(16)}`, toBlock: `0x${r[1].toString(16)}` }],
      } as never)) as { blockNumber: Hex; logIndex: Hex; transactionHash: Hex; topics: Hex[]; data: Hex }[];
      for (const l of got) logs.push({ b: Number(l.blockNumber), i: Number(l.logIndex), tx: l.transactionHash, t: l.topics, d: l.data });
      if (++done % 100 === 0) console.log(`  ${done} chunks, ${logs.length} logs`);
    }
  };
  console.log(`logs ${fromBlock}..${toBlock} (${ranges.length} chunks of ${chunk + 1} blocks, ${conc} at a time)`);
  await Promise.all(Array.from({ length: conc }, work));
  logs.sort((x, y) => x.b - y.b || x.i - y.i);

  const lido = parseAbi(["function stEthPerToken() view returns (uint256)"]);
  const vault = parseAbi(["function convertToAssets(uint256) view returns (uint256)"]);
  const navs: { block: number; rate: string }[] = [];
  for (let b = fromBlock; b <= toBlock; b += 1800) {
    const r =
      nav === "wsteth"
        ? await client.readContract({ address: WSTETH, abi: lido, functionName: "stEthPerToken", blockNumber: BigInt(b) })
        : await client.readContract({ address: SUSDE, abi: vault, functionName: "convertToAssets", args: [10n ** 18n], blockNumber: BigInt(b) });
    navs.push({ block: b, rate: (r as bigint).toString() });
  }
  const [token0, token1] = await poolTokens(pool, rpc);
  return { pool, nav, fromBlock, toBlock, refBlock: toBlock, refTs, logs, navs, token0, token1 };
}

export async function loadPoolData(pool: Hex, nav: "wsteth" | "susde", days: number, rpc: string): Promise<PoolData> {
  const f = cacheFile(pool, nav, days);
  if (existsSync(f)) {
    const d = JSON.parse(readFileSync(f, "utf8")) as PoolData;
    if (d.nav === nav && d.pool.toLowerCase() === pool.toLowerCase()) return d;
  }
  const d = await fetchPoolData(pool, nav, days, rpc);
  mkdirSync(CACHE, { recursive: true });
  writeFileSync(f, JSON.stringify(d));
  console.log(`-> ${f}`);
  return d;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const opt = (n: string, d?: string) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
  const pool = opt("--pool") as Hex;
  if (!pool) throw new Error("--pool 0x... required");
  const nav = (opt("--nav", "wsteth") as "wsteth" | "susde") ?? "wsteth";
  const d = await loadPoolData(pool, nav, Number(opt("--days", "30")), opt("--rpc", process.env.MAINNET_RPC_URL ?? "https://eth.drpc.org")!);
  console.log(`${d.logs.length} logs, ${d.navs.length} NAV points`);
}
