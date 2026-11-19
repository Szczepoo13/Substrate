/**
 * `pnpm --filter @substrate/preflight check` — ask the live pool (Unichain Sepolia by default) whether a rebalance
 * would pass, without sending anything.
 *
 *   check                          the AI agent's vault, a careful range around price, memory and NAV
 *   check --greedy                 a 12-tick range on the current price
 *   check --vault 0x… --lower -2310 --upper -2270 [--liquidity 1e18] [--rpc …] [--deployments …]
 */
import { readFileSync } from "node:fs";
import { createPublicClient, http, type Address } from "viem";
import { mandateVaultAbi } from "@substrate/abi";
import { canRebalance, poolState, type Plan } from "./index.ts";

/** "1e18", "2.5e17" or a plain integer -> bigint (BigInt() alone rejects scientific notation) */
function parseUnits(x: string): bigint {
  const m = /^(\d+)(?:\.(\d+))?e(\d+)$/i.exec(x.trim());
  if (!m) return BigInt(x);
  const frac = m[2] ?? "";
  const exp = Number(m[3]) - frac.length;
  if (exp < 0) throw new Error(`--liquidity must be a whole number: ${x}`);
  return BigInt(m[1] + frac) * 10n ** BigInt(exp);
}

const args = process.argv.slice(2);
const opt = (n: string) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : undefined;
};
const file = opt("--deployments") ?? new URL("../../../contracts/deployments/unichain-sepolia.json", import.meta.url).pathname;
const d = JSON.parse(readFileSync(file, "utf8")) as { setup: { enforceVaults: Address[] } };
const rpc = opt("--rpc") ?? process.env.RPC_URL ?? "https://unichain-sepolia-rpc.publicnode.com";
const client = createPublicClient({ transport: http(rpc) });
const vault = (opt("--vault") ?? d.setup.enforceVaults[1]) as Address;
const allocator = (await client.readContract({ address: vault, abi: mandateVaultAbi, functionName: "allocator" })) as Address;

const s = await poolState(client, vault);
let lower: number;
let upper: number;
if (opt("--lower") && opt("--upper")) {
  lower = Number(opt("--lower"));
  upper = Number(opt("--upper"));
} else if (args.includes("--greedy")) {
  lower = s.tick - 6;
  upper = s.tick + 6;
} else {
  lower = Math.min(s.tick, s.ema, s.navTick) - 10;
  upper = Math.max(s.tick, s.ema + 1, s.navTick) + 30;
}
const block = await client.getBlock();
const plan: Plan = {
  tickLower: lower,
  tickUpper: upper,
  liquidity: parseUnits(opt("--liquidity") ?? "1e18"),
  expectedTick: s.tick,
  maxTickSlippage: 50,
  deadline: block.timestamp + 600n,
};

console.log(`pool now: tick ${s.tick} · last close ${s.prevClose} · memory ${s.ema} · NAV ${s.navTick} · band [${s.bandLo}, ${s.bandHi})`);
console.log(`plan: [${lower}, ${upper}) from allocator ${allocator}`);
const v = await canRebalance(client, { vault, allocator, plan });
console.log(`${v.wouldApply ? "WOULD APPLY" : `WOULD BE REFUSED${v.reason ? ` (${v.reason})` : ""}`}: ${v.explanation}${v.reverted ? ` — ${v.reverted}` : ""}`);
console.log(`simulated, nothing sent · ${v.gasUsed} gas`);
