/**
 * Fork stand-in for Reactive Network (SPEC §9): re-implements SubstrateReactive.react() in TypeScript and calls the
 * real destination receivers (ReactiveNavOracle, RebaseTrigger) from an impersonated callback-proxy address.
 *
 * Flow 1: NAV accrues on sUSDe -> NavBeacon.poke() emits NavPosted -> receiveRate(sender, rate, ts) on ReactiveNavOracle.
 * Flow 2: pool Swap with |tick - navTick| <= maxPublicRebaseNavBps -> RebaseTrigger.trigger(sender, vault), debounced.
 * `sender` is what the callback proxy injects (reactive-lib-omni): the reactive contract's address on Reactive.
 */
import { readFileSync } from "node:fs";
import { decodeEventLog, encodeFunctionData, erc20Abi, parseAbiItem, type Address, type Hex } from "viem";
import { iPoolManagerAbi, navBeaconAbi, navOracleAbi, reactiveNavOracleAbi, rebaseTriggerAbi } from "@substrate/abi";
import type { Ctx } from "./env.ts";
import { accounts, setBalance } from "./env.ts";
import { mandate, mine, poolState, sameBlock, send } from "./chain.ts";
import { pushReq, type World } from "./actors.ts";
import { ReactiveLogic, sortEvents, type ReactiveEvent } from "./reactive-logic.ts";
import type { Recorder } from "./recorder.ts";

/** A fixed address we impersonate as the Reactive callback proxy on the fork. */
export const FAKE_PROXY: Address = "0x00000000000000000000000000000000c0ffee01";
/** Stands in for SubstrateReactive's address on the Reactive Network: the receivers accept only callbacks from it. */
export const FAKE_REACTIVE: Address = "0x00000000000000000000000000000000c0ffee02";
const DEBOUNCE_BLOCKS = 30n;
const CAP_PER_DAY = 10n ** 15n; // = the ReactiveNavOracle deployed below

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
  logic!: ReactiveLogic;
  cursor = 0n;
  maxPublicRebaseNavBps = 5;
  beacon!: Address;
  navReceiver!: Address;
  trigger!: Address;

  constructor(private w: World) {}

  async deploy() {
    const { ctx } = this.w;
    const rate = (await ctx.pub.readContract({ address: ctx.d.oracle, abi: navOracleAbi, functionName: "rate" })) as bigint;
    this.beacon = await deploy(ctx, "NavBeacon", navBeaconAbi, [ctx.d.susde]);
    this.navReceiver = await deploy(ctx, "ReactiveNavOracle", reactiveNavOracleAbi, [FAKE_PROXY, FAKE_REACTIVE, rate, CAP_PER_DAY]);
    this.trigger = await deploy(ctx, "RebaseTrigger", rebaseTriggerAbi, [FAKE_PROXY, FAKE_REACTIVE, ctx.d.factory]);
    this.maxPublicRebaseNavBps = Number((await mandate(ctx, ctx.d.enforceHook, ctx.d.setup.enforcePoolId)).maxPublicRebaseNavBps);
    if (!Number.isFinite(this.maxPublicRebaseNavBps)) throw new Error("mandate.maxPublicRebaseNavBps unreadable");
    this.logic = new ReactiveLogic(
      {
        pools: new Map([
          [ctx.d.setup.enforcePoolId.toLowerCase(), this.w.allocators.map((a) => a.enforceVault.toLowerCase())],
          [ctx.d.setup.shadowPoolId.toLowerCase(), this.w.allocators.map((a) => a.shadowVault.toLowerCase())],
        ]),
        maxPublicRebaseNavBps: this.maxPublicRebaseNavBps,
        yieldIsCurrency1: ctx.d.usde.toLowerCase() < ctx.d.susde.toLowerCase(),
        debounceBlocks: DEBOUNCE_BLOCKS,
        capPerDay: CAP_PER_DAY,
      },
      rate,
      (await ctx.pub.getBlock()).timestamp,
    );
    ctx.d.reactive = { navBeacon: this.beacon, reactiveOracle: this.navReceiver, rebaseTrigger: this.trigger, callbackProxy: FAKE_PROXY };
    await ctx.test.impersonateAccount({ address: FAKE_PROXY });
    await ctx.test.setBalance({ address: FAKE_PROXY, value: 10n ** 20n });
    this.cursor = await ctx.pub.getBlockNumber({ cacheTime: 0 });
  }

  /** What the callback proxy does: the first address argument becomes the requesting reactive contract's address. */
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
    const to = await ctx.pub.getBlockNumber({ cacheTime: 0 });
    if (to <= this.cursor) return 0;
    const from = this.cursor + 1n;
    this.cursor = to;
    let callbacks = 0;

    // react() sees events one by one in chain order: merge NAV posts, rebases and swaps, then replay them in order
    const vaultsAll = this.w.allocators.flatMap((a) => [a.enforceVault, a.shadowVault]);
    const [navLogs, rebased, swapLogs] = await Promise.all([
      ctx.pub.getLogs({ address: this.beacon, event: parseAbiItem("event NavPosted(uint256 rate, uint64 ts)"), fromBlock: from, toBlock: to }),
      ctx.pub.getLogs({
        address: vaultsAll,
        event: parseAbiItem("event BaseRebased(int24 L, int24 U, uint128 liq, address caller)"),
        fromBlock: from,
        toBlock: to,
      }),
      ctx.pub.getLogs({ address: ctx.d.poolManager, fromBlock: from, toBlock: to }),
    ]);
    const evs: ReactiveEvent[] = [];
    for (const l of navLogs) evs.push({ kind: "nav", block: l.blockNumber!, idx: l.logIndex!, rate: l.args.rate!, ts: l.args.ts! });
    for (const l of rebased) evs.push({ kind: "rebased", block: l.blockNumber!, idx: l.logIndex!, vault: l.address.toLowerCase() });
    for (const l of swapLogs) {
      try {
        const ev = decodeEventLog({ abi: iPoolManagerAbi, data: l.data, topics: l.topics });
        if (ev.eventName !== "Swap") continue;
        const a = ev.args as unknown as { id: Hex; tick: number };
        evs.push({ kind: "swap", block: l.blockNumber!, idx: l.logIndex!, poolId: a.id.toLowerCase(), tick: Number(a.tick) });
      } catch {
        // not a PoolManager event we care about
      }
    }
    if (process.env.SIM_DEBUG) console.log("events", evs.length, "from", from, "to", to);
    for (const e of sortEvents(evs)) {
      for (const cb of this.logic.apply(e)) {
        const data =
          cb.kind === "receiveRate"
            ? encodeFunctionData({ abi: reactiveNavOracleAbi, functionName: "receiveRate", args: [FAKE_REACTIVE, cb.rate, cb.ts] })
            : encodeFunctionData({ abi: rebaseTriggerAbi, functionName: "trigger", args: [FAKE_REACTIVE, cb.vault as Address] });
        await this.callback(cb.kind === "receiveRate" ? this.navReceiver : this.trigger, data);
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
  const startBlock = await ctx.pub.getBlockNumber({ cacheTime: 0 });
  for (let i = 0; i < 14; i++) {
    const e = await poolState(ctx, ctx.d.enforceHook, ctx.d.setup.enforcePoolId);
    const target = i === 0 ? e.navTick : e.navTick + (i % 2 === 0 ? -1 : 1);
    await sameBlock(ctx, [
      { account: accounts.arb, req: pushReq(ctx, w.eKey, target) },
      { account: accounts.arb, req: pushReq(ctx, w.sKey, target) },
    ], 450);
    await sim.process();
  }
  const rebased = await ctx.pub.getLogs({
    address: w.allocators.flatMap((a) => [a.enforceVault, a.shadowVault]),
    event: parseAbiItem("event BaseRebased(int24 L, int24 U, uint128 liq, address caller)"),
    fromBlock: startBlock,
  });
  const total = w.allocators.length * 2;
  const byTrigger = new Set(
    rebased.filter((l) => l.args.caller?.toLowerCase() === sim.trigger.toLowerCase()).map((l) => l.address.toLowerCase()),
  ).size;
  await rec.frame(`price follows NAV; Reactive triggers on swaps near NAV: ${byTrigger}/${total} vault bases re-centred by RebaseTrigger`);
  return sim;
}
