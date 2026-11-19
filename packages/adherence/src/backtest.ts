/**
 * `make backtest`: freeze backtest on mainnet history (SPEC §10).
 *
 *   tsx src/backtest.ts                         NAV series + any cached sUSDe/USDe pool (data/pools.json)
 *   tsx src/backtest.ts --discover              scan Uniswap v4 Initialize logs for USDe/sUSDe pools (slow, chunked)
 *   tsx src/backtest.ts --source v3:0xPOOL      use a Uniswap v3-style pool's Swap ticks
 *   tsx src/backtest.ts --source v4:0xPOOLID    use a Uniswap v4 pool's Swap ticks
 *   --days 90 --rpc https://eth.drpc.org   (LOGS_RPC_URL=<archive key> for --discover / --source)
 *   --nav susde | wsteth                     fair value: sUSDe.convertToAssets (default) or wstETH.stEthPerToken, for a
 *                                            wstETH/WETH pool (wstETH is token0 there, so a discount is a LOWER tick)
 *   LOGS_CHUNK=99                            blocks per eth_getLogs (drpc's free plan serves archive logs in 100s)
 *
 * Inputs: NAV = sUSDe.convertToAssets(1e18) at archive blocks every ~6h; market = close tick per block from Swap logs.
 * Block timestamps are approximated as 12 s per block from a reference block (post-Merge slot time); documented.
 * Output: % of time an allocator move would be refused, by reason, episode durations, time out of band.
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { createPublicClient, decodeEventLog, http, parseAbi, type Hex } from "viem";
import { iPoolManagerAbi } from "@substrate/abi";
import { DEMO_MANDATE, runBacktest, type NavPoint, type TickPoint } from "./backtest-engine.ts";

const USDE = "0x4c9EDD5852cd905f086C759E8383e09bff1E68B3";
const SUSDE = "0x9D39A5DE30e57443BfF2A8307A4256c8797A3497";
const PM = "0x000000000004444c5dc75cB358380D2e3dE08A90";
const V4_START = 21_688_329n;
const CHUNK = BigInt(process.env.LOGS_CHUNK ?? "4999"); // blocks per eth_getLogs, inclusive
if (CHUNK < 0n) throw new Error(`LOGS_CHUNK must be >= 0, got ${CHUNK}`);
const WSTETH = "0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0";

const args = process.argv.slice(2);
const opt = (n: string, d?: string) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : d;
};
const DAYS = Number(opt("--days", "90"));
const NAV = (opt("--nav", "susde") ?? "susde").toLowerCase() as "susde" | "wsteth";
if (NAV !== "susde" && NAV !== "wsteth") throw new Error(`--nav must be susde or wsteth, got ${NAV}`);
const RPC = opt("--rpc", process.env.MAINNET_RPC_URL ?? "https://eth.drpc.org")!;
const DATA = new URL("../data/", import.meta.url).pathname;
const client = createPublicClient({ transport: http(RPC, { retryCount: 5, retryDelay: 1500, timeout: 60_000 }) });
// Historical eth_getLogs needs an archive-capable key (free drpc/publicnode refuse old ranges); eth_call works on drpc.
const LOGS_RPC = process.env.LOGS_RPC_URL ?? RPC;
const logsClient = createPublicClient({ transport: http(LOGS_RPC, { retryCount: 5, retryDelay: 1500, timeout: 60_000 }) });

async function getLogsChunked(params: { address: Hex; topics?: (Hex | null)[]; from: bigint; to: bigint }) {
  const out: { blockNumber: bigint; data: Hex; topics: Hex[] }[] = [];
  for (let a = params.from; a <= params.to; a += CHUNK + 1n) {
    const b = a + CHUNK > params.to ? params.to : a + CHUNK;
    const logs = (await logsClient.request({
      method: "eth_getLogs",
      params: [{ address: params.address, topics: params.topics, fromBlock: `0x${a.toString(16)}`, toBlock: `0x${b.toString(16)}` }],
    } as never)) as { blockNumber: Hex; data: Hex; topics: Hex[] }[];
    for (const l of logs) out.push({ blockNumber: BigInt(l.blockNumber), data: l.data, topics: l.topics });
    if (process.stdout.isTTY) process.stdout.write(`\r  logs ${a}..${b}: ${out.length}   `);
  }
  if (process.stdout.isTTY) process.stdout.write("\n");
  return out;
}

async function navSeries(fromBlock: bigint, toBlock: bigint, refBlock: bigint, refTs: number): Promise<NavPoint[]> {
  const vault = parseAbi(["function convertToAssets(uint256) view returns (uint256)"]);
  const lido = parseAbi(["function stEthPerToken() view returns (uint256)"]);
  const step = 1800n; // ~6h
  const out: NavPoint[] = [];
  for (let b = fromBlock; b <= toBlock; b += step) {
    const r =
      NAV === "wsteth"
        ? await client.readContract({ address: WSTETH, abi: lido, functionName: "stEthPerToken", blockNumber: b })
        : await client.readContract({ address: SUSDE, abi: vault, functionName: "convertToAssets", args: [10n ** 18n], blockNumber: b });
    out.push({ t: refTs + Number(b - refBlock) * 12, rate: Number(r) / 1e18 });
  }
  return out;
}

async function discover() {
  const head = await client.getBlockNumber();
  const topic = "0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438"; // Initialize(...)
  const pad = (a: string) => `0x${a.slice(2).toLowerCase().padStart(64, "0")}` as Hex;
  console.log(`scanning v4 Initialize ${V4_START}..${head} for USDe/sUSDe (10k-block chunks)...`);
  const logs = await getLogsChunked({ address: PM, topics: [topic, null, pad(USDE), pad(SUSDE)], from: V4_START, to: head });
  const pools = logs.map((l) => ({ kind: "v4", id: l.topics[1], block: l.blockNumber.toString() }));
  mkdirSync(DATA, { recursive: true });
  writeFileSync(`${DATA}pools.json`, JSON.stringify(pools, null, 2));
  console.log(`found ${pools.length} v4 USDe/sUSDe pools -> data/pools.json`);
}

async function ticksFrom(source: string, from: bigint, to: bigint, refBlock: bigint, refTs: number): Promise<TickPoint[]> {
  const [kind, id] = source.split(":") as ["v3" | "v4", Hex];
  const closes = new Map<bigint, number>();
  if (kind === "v3") {
    const topic = "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67";
    for (const l of await getLogsChunked({ address: id, topics: [topic], from, to })) {
      const words = l.data.slice(2).match(/.{64}/g)!;
      let tick = Number(BigInt(`0x${words[4]}`) & 0xffffffn);
      if (tick >= 0x800000) tick -= 0x1000000;
      closes.set(l.blockNumber, tick);
    }
  } else {
    const topic = "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f"; // Swap(...)
    for (const l of await getLogsChunked({ address: PM, topics: [topic, id], from, to })) {
      const ev = decodeEventLog({ abi: iPoolManagerAbi, data: l.data, topics: l.topics as [Hex, ...Hex[]] });
      closes.set(l.blockNumber, Number((ev.args as unknown as { tick: number }).tick));
    }
  }
  return [...closes.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([b, tick]) => ({ t: refTs + Number(b - refBlock) * 12, tick }));
}

function fmtDur(s: number) {
  return s >= 3600 ? `${(s / 3600).toFixed(1)} h` : s >= 60 ? `${Math.round(s / 60)} min` : `${s} s`;
}

async function main() {
  if (args.includes("--discover")) return discover();
  const head = await client.getBlock();
  const to = head.number - 5n;
  const from = to - BigInt(DAYS * 7200);
  const refTs = Number(head.timestamp) - 5 * 12;
  console.log(`NAV series: blocks ${from}..${to} (~${DAYS} days, every ~6h)`);
  const navs = await navSeries(from, to, to, refTs);
  const first = navs[0].rate;
  const last = navs[navs.length - 1].rate;
  let maxDaily = 0;
  for (let i = 4; i < navs.length; i++) maxDaily = Math.max(maxDaily, navs[i].rate / navs[i - 4].rate - 1);
  console.log(`  NAV ${first.toFixed(6)} -> ${last.toFixed(6)}  (${(((last / first) ** (365 / DAYS) - 1) * 100).toFixed(2)}% APY)`);
  console.log(`  max 24h NAV growth ${(maxDaily * 1e4).toFixed(2)} bps vs oracle cap 10 bps/day -> cap ${maxDaily * 1e4 > 10 ? "WOULD bind" : "never binds"}`);

  let source = opt("--source");
  if (!source && NAV !== "susde") throw new Error("--nav wsteth needs --source v3:<wstETH/WETH pool> (the cached pools are sUSDe/USDe)");
  if (!source && existsSync(`${DATA}pools.json`)) {
    const pools = JSON.parse(readFileSync(`${DATA}pools.json`, "utf8")) as { kind: string; id: string }[];
    if (pools.length) source = `v4:${pools[0].id}`;
  }
  const out: Record<string, unknown> = { days: DAYS, fromBlock: from.toString(), toBlock: to.toString(), navStart: first, navEnd: last, maxDailyNavGrowthBps: maxDaily * 1e4 };
  if (!source) {
    console.log("\nno sUSDe/USDe market source: mainnet v3 pools have zero liquidity and there is no Curve NG pool;");
    console.log("run with --discover (v4 pools) or --source v3:<pool> | v4:<poolId>. NAV-only results above.");
  } else {
    console.log(`\nmarket: ${source}`);
    const ticks = await ticksFrom(source, from, to, to, refTs);
    console.log(`  ${ticks.length} blocks with swaps`);
    if (ticks.length >= 2) {
      // wstETH/WETH: the yield token is currency0 (price = WETH per wstETH), unlike USDe/sUSDe
      const r = runBacktest(ticks, navs, { ...DEMO_MANDATE, yieldIsCurrency1: NAV !== "wsteth" }, 60);
      out.result = r;
      console.log("\n| metric | value |\n|---|---|");
      console.log(`| time an allocator move would be refused | ${r.blockedPct}% |`);
      console.log(`| of which out of band | ${r.byReason.OUT_OF_BAND}% |`);
      console.log(`| of which price memory (exec deviation) | ${r.byReason.EXEC_DEVIATION}% |`);
      console.log(`| freeze episodes | ${r.episodes} |`);
      console.log(`| median / p95 / max episode | ${fmtDur(r.medianEpisodeSec)} / ${fmtDur(r.p95EpisodeSec)} / ${fmtDur(r.maxEpisodeSec)} |`);
      console.log(`| mean distance from NAV | ${r.meanAbsDiscountBps} bps |`);
    }
  }
  mkdirSync(DATA, { recursive: true });
  const file = NAV === "susde" ? "backtest.json" : `backtest-${NAV}.json`;
  writeFileSync(`${DATA}${file}`, JSON.stringify({ nav: NAV, source: source ?? null, ...out }, null, 2));
  console.log(`\n-> data/${file}`);
}

await main();
