/** Diagnostic: run the Reactive stand-in once on the current fork state and print what it decided. */
import { parseAbiItem } from "viem";
import { mandateVaultAbi } from "@substrate/abi";
import { makeCtx, accounts } from "./env.ts";
import { buildWorld, pushReq } from "./actors.ts";
import { poolState, sameBlock } from "./chain.ts";
import { ReactiveSim } from "./reactive-sim.ts";

const ctx = makeCtx();
const w = await buildWorld(ctx);
const sim = new ReactiveSim(w);
await sim.deploy();
console.log("maxPublicRebaseNavBps", sim.maxPublicRebaseNavBps, "lastRate", sim.logic.lastRate);
for (const a of w.allocators) {
  const n = await ctx.pub.readContract({ address: a.enforceVault, abi: mandateVaultAbi, functionName: "needsRebase" });
  console.log(a.label, "needsRebase", n);
}
const e = await poolState(ctx, ctx.d.enforceHook, ctx.d.setup.enforcePoolId);
console.log("pool tick", e.tick, "hook navTick", e.navTick);
await sameBlock(ctx, [
  { account: accounts.arb, req: pushReq(ctx, w.eKey, e.navTick - 3) },
  { account: accounts.arb, req: pushReq(ctx, w.sKey, e.navTick - 3) },
]);
const n = await sim.process();
console.log("callbacks sent", n);
const trig = await ctx.pub.getLogs({
  address: sim.trigger,
  event: parseAbiItem("event Triggered(address indexed vault, bool needed, bool ok, bytes reason)"),
  fromBlock: (await ctx.pub.getBlockNumber({ cacheTime: 0 })) - 20n,
});
for (const l of trig) console.log("Triggered", l.args.vault, "needed", l.args.needed, "ok", l.args.ok, l.args.reason);
