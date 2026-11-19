/**
 * `pnpm --filter @substrate/preflight check` — ask the live pool (Unichain Sepolia by default) whether a rebalance
 * would pass, without sending anything.
 *
 *   check                          the AI agent's vault, a range the mandate allows (suggestRange)
 *   check --greedy                 a 12-tick range on the current price
 *   check --vault 0x… --lower 2265 --upper 2310 [--liquidity 1e18] [--rpc …] [--deployments …]
 * Liquidity defaults to the most the vault can fund within the mandate's ratio, so a refusal is about policy.
 */
import { readFileSync } from "node:fs";
import { createPublicClient, http, type Address } from "viem";
import { checkRange, mandateOf, parseUnits, poolState, suggestRange } from "./index.ts";

const args = process.argv.slice(2);
const opt = (n: string) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : undefined;
};
const file = opt("--deployments") ?? new URL("../../../contracts/deployments/unichain-sepolia.json", import.meta.url).pathname;
const d = JSON.parse(readFileSync(file, "utf8")) as { setup: { enforceVaults: Address[] } };
const client = createPublicClient({ transport: http(opt("--rpc") ?? process.env.RPC_URL ?? "https://unichain-sepolia-rpc.publicnode.com") });
const vault = (opt("--vault") ?? d.setup.enforceVaults[1]) as Address;

const [s, m] = await Promise.all([poolState(client, vault), mandateOf(client, vault)]);
console.log(`pool now: tick ${s.tick} · last close ${s.prevClose} · memory ${s.ema} · NAV ${s.navTick} · band [${s.bandLo}, ${s.bandHi})`);
console.log(`mandate: width ${m.minActiveWidth}-${m.maxActiveWidth}, margin ${m.activeMarginTicks}, close vs memory <= ${m.maxExecDeviationBps}`);

let range: { tickLower: number; tickUpper: number } | undefined;
if (opt("--lower") && opt("--upper")) range = { tickLower: Number(opt("--lower")), tickUpper: Number(opt("--upper")) };
else if (args.includes("--greedy")) range = { tickLower: s.tick - 6, tickUpper: s.tick + 6 };
else {
  range = suggestRange(s, m);
  if (!range) {
    console.log("no compliant range now: the price, its memory and NAV are too far apart; wait for the price to hold");
    process.exit(0);
  }
}

const r = await checkRange(client, { vault, ...range, liquidity: opt("--liquidity") ? parseUnits(opt("--liquidity")!) : undefined });
const v = r.verdict;
console.log(`plan: [${r.plan.tickLower}, ${r.plan.tickUpper}) · liquidity ${r.plan.liquidity}`);
console.log(`${v.wouldApply ? "WOULD APPLY" : `WOULD BE REFUSED${v.reason ? ` (${v.reason})` : ""}`}: ${v.explanation}${v.reverted ? ` — ${v.reverted}` : ""}`);
console.log(`simulated, nothing sent · ${v.gasUsed} gas`);
