import { makeCtx } from "./env.ts";
import { pendingFees, poolStateSlot } from "./chain.ts";
import { mandateVaultAbi } from "@substrate/abi";
const ctx = makeCtx();
for (const v of [...ctx.d.setup.enforceVaults, ...ctx.d.setup.shadowVaults]) {
  const r = (n: string) => ctx.pub.readContract({ address: v, abi: mandateVaultAbi, functionName: n as never }) as Promise<any>;
  const id = await r("poolId");
  const st = BigInt(poolStateSlot(id));
  const fb = await pendingFees(ctx, st, v, await r("baseL"), await r("baseU"), 0n);
  const fa = await pendingFees(ctx, st, v, await r("activeL"), await r("activeU"), 1n);
  console.log(v.slice(0, 8), "base fees", fb.map((x) => (Number(x) / 1e18).toFixed(3)), "active fees", fa.map((x) => (Number(x) / 1e18).toFixed(3)));
}
