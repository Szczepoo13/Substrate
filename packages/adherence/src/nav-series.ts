/**
 * A fair-value series for an L2 replay, read on Ethereum mainnet at the L2's timestamps (e.g. wstETH on Arbitrum is
 * priced by mainnet Lido's stEthPerToken). Output: [[unixTs, rateWei], ...] for incident-replay --nav file:<path>.
 *   tsx src/nav-series.ts --source wsteth --from-ts 1701713990 --to-ts 1704339395 --step 21600 --out data/navs/wsteth-2023-12.json
 *   --source wsteth         Lido's staking rate (stEthPerToken): the fair value of the token
 *   --source wsteth-market  staking rate x the market stETH/ETH feed (FeedNavOracle with a base, as on chain): where
 *                           the market prices it
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { createPublicClient, http, parseAbi } from "viem";

const a = process.argv.slice(2);
const opt = (n: string, d?: string) => (a.includes(n) ? a[a.indexOf(n) + 1] : d);
const SOURCE = opt("--source", "wsteth");
const FROM = Number(opt("--from-ts"));
const TO = Number(opt("--to-ts"));
const STEP = Number(opt("--step", "21600"));
const OUT = opt("--out")!;
const client = createPublicClient({ transport: http(opt("--rpc", process.env.MAINNET_RPC_URL ?? "https://eth.drpc.org"), { retryCount: 6, retryDelay: 2000, timeout: 60_000 }) });

const tsOf = async (b: bigint) => Number((await client.getBlock({ blockNumber: b })).timestamp);

/** the last mainnet block at or before `ts`: jump by 12 s slots, then step to the exact block (missed slots) */
async function blockAt(ts: number, guess?: bigint): Promise<bigint> {
  const head = await client.getBlock();
  let b = guess ?? head.number - BigInt(Math.max(0, Math.floor((Number(head.timestamp) - ts) / 12)));
  for (let k = 0; k < 8; k++) {
    const d = Math.trunc((ts - (await tsOf(b))) / 12);
    if (d === 0) break;
    b += BigInt(d);
  }
  while ((await tsOf(b)) > ts) b -= 1n;
  while ((await tsOf(b + 1n)) <= ts) b += 1n;
  return b;
}

const lido = parseAbi(["function stEthPerToken() view returns (uint256)"]);
const feedAbi = parseAbi(["function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)"]);
const WSTETH = "0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0";
const STETH_ETH = "0x86392dC19c0b719886221c78AB11eb8Cf5c52812"; // Chainlink "STETH / ETH", 18 decimals
if (SOURCE !== "wsteth" && SOURCE !== "wsteth-market") throw new Error("--source wsteth | wsteth-market");
const out: [number, string][] = [];
let guess: bigint | undefined;
for (let ts = FROM; ts <= TO + STEP; ts += STEP) {
  const t = Math.min(ts, TO);
  const b = await blockAt(t, guess);
  guess = b + BigInt(Math.floor(STEP / 12));
  let r = (await client.readContract({ address: WSTETH, abi: lido, functionName: "stEthPerToken", blockNumber: b })) as bigint;
  if (SOURCE === "wsteth-market") {
    const [, answer] = (await client.readContract({ address: STETH_ETH, abi: feedAbi, functionName: "latestRoundData", blockNumber: b })) as readonly [bigint, bigint, bigint, bigint, bigint];
    r = (r * answer) / 10n ** 18n; // = FeedNavOracle(feed, base) on chain
  }
  out.push([t, r.toString()]);
  if (t === TO) break;
}
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(out));
console.log(`${out.length} points, ${out[0][1]} .. ${out[out.length - 1][1]} -> ${OUT}`);
