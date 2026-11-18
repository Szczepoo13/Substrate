/**
 * Testnet smoke test (Unichain Sepolia, or an anvil fork of it with FORK=1).
 * One deployer key plays curator, owner and allocator. Steps, each with its tx hash:
 *   1. allocator sets a covering active range            -> ActiveSet
 *   2. price pushed +15 ticks, plan in the next block      -> PolicyViolationRejected(EXEC_DEVIATION), tx succeeds
 *   3. price back to NAV
 *   4. Reactive receivers (FORK=1 only: called from the REAL callback proxy address, impersonated):
 *      a stranger can't call them; the proxy carrying our reactive contract's address can (NavCheckpoint, Triggered)
 *   5. owner withdraws 10%                                  -> Withdrawn
 *
 *   FORK=1 RPC_URL=http://127.0.0.1:8546 CHAIN_ID=1301 DEPLOYMENTS=../../contracts/deployments/local-unichain-fork.json \
 *     PRIVATE_KEY=0x... pnpm --filter @substrate/scenarios exec tsx src/testnet-smoke.ts
 */
import { writeFileSync } from "node:fs";
import { decodeEventLog, encodeFunctionData, parseAbi, type Address, type Hex, type TransactionReceipt } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { mandateVaultAbi, reactiveNavOracleAbi, rebaseTriggerAbi, swapHelperAbi } from "@substrate/abi";
import { loadDeployments, makeCtx } from "./env.ts";
import { poolKeyOf, poolState, send } from "./chain.ts";
import { containingPlan } from "./actors.ts";

const FORK = process.env.FORK === "1";
const pk = process.env.PRIVATE_KEY as Hex | undefined;
if (!pk) throw new Error("PRIVATE_KEY missing");
const me = privateKeyToAccount(pk);
const d = loadDeployments();
const ctx = makeCtx(d);
const s = d.setup;
const results: { step: string; tx?: Hex; ok: boolean; note: string }[] = [];
const vault = s.enforceVaults[0];
const hook = d.enforceHook;
const id = s.enforcePoolId;

function events(r: TransactionReceipt, abi: readonly unknown[]) {
  return r.logs.flatMap((l) => {
    try {
      return [decodeEventLog({ abi: abi as never, data: l.data, topics: l.topics })];
    } catch {
      return [];
    }
  }) as unknown as { eventName: string; args: Record<string, unknown> }[];
}

function record(step: string, r: TransactionReceipt | undefined, ok: boolean, note: string) {
  results.push({ step, tx: r?.transactionHash, ok, note });
  console.log(`${ok ? "OK  " : "FAIL"} ${step.padEnd(32)} ${note}${r ? `  tx ${r.transactionHash}` : ""}`);
}

const secs = FORK ? 12 : 0; // on a fork we control time; on a live chain blocks come every ~1 s anyway
const tx = (req: Parameters<typeof send>[2]) => (FORK ? send(ctx, me, req, secs) : sendLive(req));

async function sendLive(req: Parameters<typeof send>[2]) {
  const hash = await ctx.wallet(me).writeContract({ ...(req as object), account: me, chain: ctx.pub.chain } as never);
  const r = await ctx.pub.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`reverted ${hash}`);
  return r;
}

// 1. covering range
{
  const p = await containingPlan(ctx, vault, hook, id, 40);
  const r = await tx({ address: vault, abi: mandateVaultAbi, functionName: "setActive", args: [p] });
  const ok = events(r, mandateVaultAbi).some((e) => e.eventName === "ActiveSet");
  record("1 setActive (covering range)", r, ok, ok ? "APPROVED" : "expected ActiveSet");
}

// 2. push, then a plan in a later block: the price memory rejects it
const key = await poolKeyOf(ctx, vault);
const st0 = await poolState(ctx, hook, id);
// push towards a discount (sUSDe cheaper than NAV): still inside the band (+15 of 30 bps), so the refusal comes from
// the price memory alone. A discount is a HIGHER tick only when sUSDe is currency1.
const discount = d.usde.toLowerCase() < d.susde.toLowerCase() ? 15 : -15;
{
  const r = await tx({
    address: d.swapHelper,
    abi: swapHelperAbi,
    functionName: "swapToTick",
    args: [key, st0.tick + discount, 10n ** 30n],
  });
  record("2a push 15 ticks to a discount", r, true, `tick ${st0.tick} -> ${(await poolState(ctx, hook, id)).tick}`);
  const p = await containingPlan(ctx, vault, hook, id, 44);
  const r2 = await tx({ address: vault, abi: mandateVaultAbi, functionName: "setActive", args: [p] });
  const rej = events(r2, mandateVaultAbi).find((e) => e.eventName === "PolicyViolationRejected");
  const reason = rej ? Number(rej.args.reason) : -1;
  // EXEC_DEVIATION (2): the move comes in a later block, inside the band, away from the price memory
  record("2b setActive after the push", r2, reason === 2, rej ? `soft-rejected, reason code ${reason}${reason === 2 ? " (EXEC_DEVIATION)" : ""}` : "expected PolicyViolationRejected");
}

// 3. back to NAV
{
  const r = await tx({ address: d.swapHelper, abi: swapHelperAbi, functionName: "swapToTick", args: [key, st0.navTick, 10n ** 30n] });
  record("3 price back to NAV", r, true, `tick ${(await poolState(ctx, hook, id)).tick}`);
}

// 4. Reactive receivers with the real callback proxy (fork only)
if (FORK) {
  const proxy = d.callbackProxy as Address;
  const oracle = d.oracle;
  const trigger = d.rebaseTrigger as Address;
  const sender = d.reactiveSender as Address; // what the proxy injects: SubstrateReactive's address on Lasna
  if (!sender) throw new Error("deployments json has no reactiveSender (redeploy with `make testnet`)");
  // a stranger is refused
  try {
    await ctx.pub.call({
      account: "0x000000000000000000000000000000000000dEaD",
      to: oracle,
      data: encodeFunctionData({ abi: reactiveNavOracleAbi, functionName: "receiveRate", args: [sender, 1n, 1n] }),
    });
    record("4a receiveRate from a stranger", undefined, false, "should have reverted");
  } catch {
    record("4a receiveRate from a stranger", undefined, true, "reverted (NotAuthorized: not the callback proxy)");
  }
  await ctx.test.impersonateAccount({ address: proxy });
  await ctx.test.setBalance({ address: proxy, value: 10n ** 19n });
  const rate = (await ctx.pub.readContract({ address: oracle, abi: parseAbi(["function rate() view returns (uint256)"]), functionName: "rate" })) as bigint;
  const b = await ctx.pub.getBlock();
  const viaProxy = async (to: Address, data: Hex) => {
    const hash = await ctx.wallet({ address: proxy, type: "json-rpc" } as never).sendTransaction({ account: proxy, to, data, chain: ctx.pub.chain, gas: 1_000_000n } as never);
    return ctx.pub.waitForTransactionReceipt({ hash });
  };
  const r1 = await viaProxy(oracle, encodeFunctionData({ abi: reactiveNavOracleAbi, functionName: "receiveRate", args: [sender, rate + rate / 2000n, b.timestamp + 1n] }));
  const cp = events(r1, reactiveNavOracleAbi).find((e) => e.eventName === "NavCheckpoint");
  record("4b receiveRate via callback proxy", r1, r1.status === "success" && !!cp, cp ? `NavCheckpoint rate ${cp.args.rate} capped=${cp.args.capped}` : "no checkpoint");
  const r2 = await viaProxy(trigger, encodeFunctionData({ abi: rebaseTriggerAbi, functionName: "trigger", args: [sender, vault] }));
  const tr = events(r2, rebaseTriggerAbi).find((e) => e.eventName === "Triggered");
  record("4c trigger via callback proxy", r2, r2.status === "success" && !!tr, tr ? `Triggered needed=${tr.args.needed} ok=${tr.args.ok}` : "no Triggered");
  await ctx.test.stopImpersonatingAccount({ address: proxy });
}

// 5. owner exit
{
  const r = await tx({ address: vault, abi: mandateVaultAbi, functionName: "withdraw", args: [1_000] });
  const ok = events(r, mandateVaultAbi).some((e) => e.eventName === "Withdrawn");
  record("5 owner withdraw 10%", r, ok, ok ? "Withdrawn" : "expected Withdrawn");
}

const failed = results.filter((r) => !r.ok).length;
const out = new URL(`../../../contracts/deployments/${FORK ? "local-unichain-fork" : "unichain-sepolia"}-smoke.json`, import.meta.url).pathname;
writeFileSync(out, JSON.stringify({ chainId: d.chainId, fork: FORK, results }, null, 2));
console.log(`\n${results.length - failed}/${results.length} steps ok -> ${out}`);
process.exit(failed ? 1 : 0);
