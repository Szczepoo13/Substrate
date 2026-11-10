/**
 * Fork stand-in for Reactive Network (SPEC §9): re-implements SubstrateReactive.react() in TypeScript and calls the
 * real destination receivers (ReactiveNavOracle, RebaseTrigger) from an impersonated callback-proxy address.
 *
 * Flow 1: NAV accrues on sUSDe -> NavBeacon.poke() emits NavPosted -> receiveRate(rvm, rate, ts) on ReactiveNavOracle.
 * Flow 2: pool Swap with |tick - navTick| <= maxPublicRebaseNavBps -> RebaseTrigger.trigger(rvm, vault), debounced.
 */
import { readFileSync } from "node:fs";
import { decodeEventLog, encodeFunctionData, erc20Abi, parseAbiItem, type Address, type Hex } from "viem";
import { iPoolManagerAbi, navBeaconAbi, navOracleAbi, reactiveNavOracleAbi, rebaseTriggerAbi } from "@substrate/abi";
import type { Ctx } from "./env.ts";
import { accounts, setBalance } from "./env.ts";
import { mine, poolState, send } from "./chain.ts";
import type { World } from "./actors.ts";
import type { Recorder } from "./recorder.ts";

/** A fixed address we impersonate as the Reactive callback proxy on the fork. */
export const FAKE_PROXY: Address = "0x00000000000000000000000000000000c0ffee01";
const DEBOUNCE_BLOCKS = 30n;

function artifact(name: string): Hex {
  const p = new URL(`../../../contracts/out/${name}.sol/${name}.json`, import.meta.url).pathname;
  return JSON.parse(readFileSync(p, "utf8")).bytecode.object as Hex;
}

async function deploy(ctx: Ctx, name: string, abi: readonly unknown[], args: readonly unknown[]): Promise<Address> {
  const hash = await ctx.wallet(accounts.owner).deployContract({
    abi: abi as never,
    bytecode: artifact(name),
    args: args as never,
    account: accounts.owner,
    chain: ctx.pub.chain,
  });
  const r = await ctx.pub.waitForTransactionReceipt({ hash });
  if (!r.contractAddress) throw new Error(`deploy ${name} failed`);
  return r.contractAddress;
}

export class ReactiveSim {
  lastRate = 0n;
  lastTrigger = new Map<string, bigint>();
  cursor = 0n;
  beacon!: Address;
  navReceiver!: Address;
  trigger!: Address;

  constructor(private w: World) {}

  async deploy() {
    const { ctx } = this.w;
    const rate = (await ctx.pub.readContract({ address: ctx.d.oracle, abi: navOracleAbi, functionName: "rate" })) as bigint;
    this.beacon = await deploy(ctx, "NavBeacon", navBeaconAbi, [ctx.d.susde]);
    this.navReceiver = await deploy(ctx, "ReactiveNavOracle", reactiveNavOracleAbi, [FAKE_PROXY, rate, 10n ** 15n]);
    this.trigger = await deploy(ctx, "RebaseTrigger", rebaseTriggerAbi, [FAKE_PROXY, ctx.d.factory]);
    this.lastRate = rate;
    ctx.d.reactive = { navBeacon: this.beacon, reactiveOracle: this.navReceiver, rebaseTrigger: this.trigger, callbackProxy: FAKE_PROXY };
    await ctx.test.impersonateAccount({ address: FAKE_PROXY });
    await ctx.test.setBalance({ address: FAKE_PROXY, value: 10n ** 20n });
    this.cursor = await ctx.pub.getBlockNumber();
  }

  /** What the callback proxy does: the first address argument becomes the RVM id (= deployer of the receivers). */
  private async callback(target: Address, data: Hex) {
    const { ctx } = this.w;
    const b = await ctx.pub.getBlock();
    await ctx.test.setNextBlockTimestamp({ timestamp: b.timestamp + 2n });
    const hash = await ctx.wallet({ address: FAKE_PROXY, type: "json-rpc" } as never).sendTransaction({
      account: FAKE_PROXY,
      to: target,
      data,
      chain: ctx.pub.chain,
      gas: 3_000_000n,
    } as never);
    return ctx.pub.waitForTransactionReceipt({ hash });
  }

  /** react() over every new NavPosted / Swap log since the last call. */
  async process() {
    const { ctx } = this.w;
    const to = await ctx.pub.getBlockNumber();
    if (to <= this.cursor) return 0;
    const from = this.cursor + 1n;
    this.cursor = to;
    let callbacks = 0;

    const navLogs = await ctx.pub.getLogs({
      address: this.beacon,
      event: parseAbiItem("event NavPosted(uint256 rate, uint64 ts)"),
      fromBlock: from,
      toBlock: to,
    });
    for (const l of navLogs) {
      this.lastRate = l.args.rate!;
      await this.callback(
        this.navReceiver,
        encodeFunctionData({ abi: reactiveNavOracleAbi, functionName: "receiveRate", args: [accounts.owner.address, l.args.rate!, l.args.ts!] }),
      );
      callbacks++;
    }

    const swapLogs = await ctx.pub.getLogs({ address: ctx.d.poolManager, fromBlock: from, toBlock: to });
    const pools = new Map<string, Address[]>([
      [ctx.d.setup.enforcePoolId.toLowerCase(), this.w.allocators.map((a) => a.enforceVault)],
      [ctx.d.setup.shadowPoolId.toLowerCase(), this.w.allocators.map((a) => a.shadowVault)],
    ]);
    for (const l of swapLogs) {
      let ev;
      try {
        ev = decodeEventLog({ abi: iPoolManagerAbi, data: l.data, topics: l.topics });
      } catch {
        continue;
      }
      if (ev.eventName !== "Swap") continue;
      const a = ev.args as unknown as { id: Hex; tick: number };
      const vaults = pools.get(a.id.toLowerCase());
      if (!vaults) continue;
      const navTick = (await poolState(ctx, ctx.d.enforceHook, ctx.d.setup.enforcePoolId)).navTick;
      if (Math.abs(a.tick - navTick) > 5) continue;
      for (const v of vaults) {
        const last = this.lastTrigger.get(v);
        if (last !== undefined && l.blockNumber! < last + DEBOUNCE_BLOCKS) continue;
        this.lastTrigger.set(v, l.blockNumber!);
        await this.callback(this.trigger, encodeFunctionData({ abi: rebaseTriggerAbi, functionName: "trigger", args: [accounts.owner.address, v] }));
        callbacks++;
      }
    }
    return callbacks;
  }
}

/** Demo scene: NAV grows ~15 bps, Reactive relays it, the band moves, Reactive re-bases every vault near NAV. */
export async function reactiveSim(w: World, rec: Recorder) {
  const { ctx } = w;
  const sim = new ReactiveSim(w);
  await sim.deploy();

  // yield accrues on sUSDe (USDe flows into the vault: NAV up ~15 bps)
  const assets = await ctx.pub.readContract({ address: ctx.d.usde, abi: erc20Abi, functionName: "balanceOf", args: [ctx.d.susde] });
  await setBalance(ctx, ctx.d.usde, ctx.d.susde, assets + (assets * 15n) / 10_000n);
  for (let d = 0; d < 2; d++) {
    await mine(ctx, 86_400);
    await send(ctx, accounts.arb, { address: ctx.d.oracle, abi: navOracleAbi, functionName: "update" }, 1);
  }
  await send(ctx, accounts.arb, { address: sim.beacon, abi: navBeaconAbi, functionName: "poke" }, 1);
  await sim.process();
  await rec.frame("sUSDe yield accrues (+15 bps NAV); NavBeacon posts it, Reactive relays NAV to the pool chain");

  // the market follows NAV; every swap near NAV is seen by Reactive, which triggers rebases (debounced)
  for (let i = 0; i < 8; i++) {
    const e = await poolState(ctx, ctx.d.enforceHook, ctx.d.setup.enforcePoolId);
    const { pushReq } = await import("./actors.ts");
    const { sameBlock } = await import("./chain.ts");
    await sameBlock(ctx, [
      { account: accounts.arb, req: pushReq(ctx, w.eKey, e.navTick) },
      { account: accounts.arb, req: pushReq(ctx, w.sKey, e.navTick) },
    ], 450);
    await sim.process();
  }
  await rec.frame("price follows NAV; Reactive sees swaps near NAV and calls RebaseTrigger: bases re-centred");
  return sim;
}
