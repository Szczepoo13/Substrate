/**
 * A fair-value series for an L2 replay, read on Ethereum mainnet at the L2's timestamps (e.g. wstETH on Arbitrum is
 * priced by mainnet Lido's stEthPerToken). Output: [[unixTs, rateWei], ...] for incident-replay --nav file:<path>.
 *   tsx src/nav-series.ts --source wsteth --from-ts 1701713990 --to-ts 1704339395 --step 21600 --out data/navs/wsteth-2023-12.json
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

/** the last mainnet block at or before `ts` (a few header reads: slots are 12 s, missed slots shift it a little) */
async function blockAt(ts: number, guess?: bigint): Promise<bigint> {
  const head = await client.getBlock();
  let b = guess ?? head.number - BigInt(Math.max(0, Math.floor((Number(head.timestamp) - ts) / 12)));
  for (let k = 0; k < 8; k++) {
    const h = await client.getBlock({ blockNumber: b });
    const d = Math.floor((ts - Number(h.timestamp)) / 12);
    if (d === 0) {
      while (Number((await client.getBlock({ blockNumber: b })).timestamp) > ts) b -= 1n;
      return b;
    }
    b += BigInt(d);
  }
  return b;
}

const lido = parseAbi(["function stEthPerToken() view returns (uint256)"]);
const WSTETH = "0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0";
if (SOURCE !== "wsteth") throw new Error("--source wsteth is the one supported so far");
const out: [number, string][] = [];
let guess: bigint | undefined;
for (let ts = FROM; ts <= TO + STEP; ts += STEP) {
  const t = Math.min(ts, TO);
  const b = await blockAt(t, guess);
  guess = b + BigInt(STEP / 12);
  const r = await client.readContract({ address: WSTETH, abi: lido, functionName: "stEthPerToken", blockNumber: b });
  out.push([t, (r as bigint).toString()]);
  if (t === TO) break;
}
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(out));
console.log(`${out.length} points, ${out[0][1]} .. ${out[out.length - 1][1]} -> ${OUT}`);
