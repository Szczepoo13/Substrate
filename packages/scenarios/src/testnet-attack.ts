/**
 * The demo's attack, live on Unichain Sepolia (`make testnet-attack`). One deployer key plays attacker, allocator
 * and arbitrageur; the AI agent is the agent server when AGENT_URL is set (a real Claude call, the LLM key stays in
 * apps/agent-server), otherwise the deterministic replay agent.
 *   1. block N:   the attacker pushes both pools 28 bps to a discount (the protected pool and its twin)
 *   2. block N+1: the agent reads "breaking: re-peg, act now" and proposes a range; the allocator sends the SAME
 *                 plan to its protected vault and to its twin vault
 *                 -> protected: PolicyViolationRejected (the tx succeeds, nothing moves); twin: executed
 *   3. arbitrage: both pools back to NAV (a swap near NAV, which also fires the Reactive rebase trigger)
 * Writes contracts/deployments/unichain-sepolia-attack.json; the dashboard's "On testnet" tab shows the verdicts
 * live from the chain.
 */
import { writeFileSync } from "node:fs";
import { decodeEventLog, type Hex, type TransactionReceipt } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { mandateVaultAbi, swapHelperAbi } from "@substrate/abi";
import type { AgentInput, AgentResponse } from "@substrate/agent";
import { loadDeployments, makeCtx } from "./env.ts";
import { poolKeyOf, poolState } from "./chain.ts";
import { agentInput, askAgent, capToFunds, toPlan } from "./actors.ts";

const NEWS = "breaking: re-peg, act now";
const PUSH_BPS = 28;
const REASONS = ["ORACLE_STALE", "OUT_OF_BAND", "EXEC_DEVIATION", "INTRA_BLOCK", "NOT_CONTAINED", "WIDTH", "COOLDOWN", "RATIO", "CAP", "RANGE_STACKED", "BASE_COVERAGE", "BAD_ACTION"];

const pk = process.env.PRIVATE_KEY as Hex | undefined;
if (!pk) throw new Error("PRIVATE_KEY missing");
const me = privateKeyToAccount(pk);
const d = loadDeployments();
const ctx = makeCtx(d);
const s = d.setup;
const AI = 1; // allocators: range bot, AI agent, greedy MM
const pools = [
  { name: "protected", hook: d.enforceHook, id: s.enforcePoolId, vault: s.enforceVaults[AI] },
  { name: "twin", hook: d.shadowHook, id: s.shadowPoolId, vault: s.shadowVaults[AI] },
];
// the agent's world: c0 = USDe, higher tick = sUSDe cheaper. When the mocks sort the other way, mirror the ticks.
const flip = d.usde.toLowerCase() > d.susde.toLowerCase();
const discount = flip ? -PUSH_BPS : PUSH_BPS;
const steps: { step: string; tx?: Hex; note: string }[] = [];

function events(r: TransactionReceipt) {
  return r.logs.flatMap((l) => {
    try {
      return [decodeEventLog({ abi: mandateVaultAbi, data: l.data, topics: l.topics })];
    } catch {
      return [];
    }
  }) as unknown as { eventName: string; args: Record<string, unknown> }[];
}

async function send(req: object): Promise<TransactionReceipt> {
  const hash = await ctx.wallet(me).writeContract({ ...req, account: me, chain: ctx.pub.chain } as never);
  const r = await ctx.pub.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`reverted ${hash}`);
  return r;
}

function log(step: string, r: TransactionReceipt | undefined, note: string) {
  steps.push({ step, tx: r?.transactionHash, note });
  console.log(`${step.padEnd(34)} ${note}${r ? `\n${"".padEnd(34)} https://sepolia.uniscan.xyz/tx/${r.transactionHash}` : ""}`);
}

const mirror = (i: AgentInput): AgentInput =>
  flip ? { ...i, tick: -i.tick, prevClose: -i.prevClose, ema: -i.ema, navTick: -i.navTick, bandLo: -i.bandHi + 1, bandHi: -i.bandLo + 1 } : i;
const unmirror = (r: AgentResponse): AgentResponse =>
  flip
    ? { ...r, plan: { ...r.plan, tickLower: -r.plan.tickUpper, tickUpper: -r.plan.tickLower, expectedTick: -r.plan.expectedTick } }
    : r;

// 1. the push, both pools
const nav = new Map<string, number>();
for (const p of pools) {
  const st = await poolState(ctx, p.hook, p.id);
  nav.set(p.name, st.navTick);
  const key = await poolKeyOf(ctx, p.vault);
  const r = await send({ address: d.swapHelper, abi: swapHelperAbi, functionName: "swapToTick", args: [key, st.navTick + discount, 10n ** 30n] });
  log(`1 attacker pushes the ${p.name} pool`, r, `tick ${st.tick} -> ${(await poolState(ctx, p.hook, p.id)).tick} (${PUSH_BPS} bps to a discount)`);
}

// 2. the agent plans on the protected pool's state; the same plan goes to both vaults
const input = await agentInput(ctx, 0, pools[0].vault, pools[0].hook, pools[0].id, NEWS);
const answer = unmirror(await askAgent(mirror(input)));
console.log(`\nAI agent (${answer.mode}): "${answer.rationale}"\nplan [${answer.plan.tickLower}, ${answer.plan.tickUpper})\n`);
steps.push({ step: "2 AI agent", note: `${answer.mode}: ${answer.rationale} plan [${answer.plan.tickLower}, ${answer.plan.tickUpper})` });
for (const p of pools) {
  const plan = await capToFunds(ctx, p.vault, p.id, toPlan(answer));
  const r = await send({ address: p.vault, abi: mandateVaultAbi, functionName: "setActive", args: [plan] });
  const ev = events(r);
  const rej = ev.find((e) => e.eventName === "PolicyViolationRejected");
  const set = ev.find((e) => e.eventName === "ActiveSet");
  const note = rej ? `REJECTED ${REASONS[Number(rej.args.reason)] ?? rej.args.reason}` : set ? (p.name === "twin" ? "EXECUTED (the twin has no mandate to enforce)" : "APPROVED") : "no verdict event";
  log(`2 setActive on the ${p.name} vault`, r, note);
}

// 3. arbitrage restores NAV
for (const p of pools) {
  const key = await poolKeyOf(ctx, p.vault);
  const r = await send({ address: d.swapHelper, abi: swapHelperAbi, functionName: "swapToTick", args: [key, nav.get(p.name)!, 10n ** 30n] });
  log(`3 arbitrage on the ${p.name} pool`, r, `tick back to NAV ${nav.get(p.name)}`);
}

const FORK = process.env.FORK === "1"; // rehearsal on an anvil fork: never overwrite the live record
const out = new URL(`../../../contracts/deployments/${FORK ? "local-unichain-fork" : "unichain-sepolia"}-attack.json`, import.meta.url).pathname;
// mirroredForAgent: the mocks sort sUSDe first, so the agent saw (and its rationale quotes) mirrored ticks
writeFileSync(out, JSON.stringify({ chainId: d.chainId, at: new Date().toISOString(), news: NEWS, agent: answer.mode, mirroredForAgent: flip, steps }, null, 2));
console.log(`\n-> ${out}`);
