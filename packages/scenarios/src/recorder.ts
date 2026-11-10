import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Frame, Recording, RunMeta, SerializedLog } from "@substrate/adherence";
import { LiveLogSource, serializeLog } from "@substrate/adherence";
import type { Ctx } from "./env.ts";
import { holdings, navRate, poolState } from "./chain.ts";
import type { World } from "./actors.ts";

/** Captures a Frame after each scenario step and, at the end, every log the run produced. */
export class Recorder {
  frames: Frame[] = [];
  agent: Recording["agent"] = [];
  startBlock = 0n;
  private step = 0;

  constructor(private w: World, public scenario: string) {}

  async start() {
    this.startBlock = (await this.w.ctx.pub.getBlockNumber()) + 1n;
  }

  async frame(label: string): Promise<Frame> {
    const { ctx } = this.w;
    const s = ctx.d.setup;
    const [enforce, shadow, nav, block] = await Promise.all([
      poolState(ctx, ctx.d.enforceHook, s.enforcePoolId),
      poolState(ctx, ctx.d.shadowHook, s.shadowPoolId),
      navRate(ctx),
      ctx.pub.getBlock(),
    ]);
    const vaults = [];
    for (const a of this.w.allocators) {
      vaults.push(await holdings(ctx, a.enforceVault, enforce.tick, nav));
      vaults.push(await holdings(ctx, a.shadowVault, shadow.tick, nav));
    }
    const f: Frame = {
      step: this.step++,
      blockNumber: block.number.toString(),
      timestamp: Number(block.timestamp),
      label,
      enforce,
      shadow,
      navRate: nav.toString(),
      vaults,
    };
    this.frames.push(f);
    console.log(
      `[${String(f.step).padStart(3)}] blk ${f.blockNumber} tick E ${enforce.tick} / S ${shadow.tick}  ema ${enforce.ema}  nav ${enforce.navTick}  | ${label}`,
    );
    return f;
  }

  meta(): RunMeta {
    const { ctx } = this.w;
    return {
      chainId: ctx.d.chainId,
      poolManager: ctx.d.poolManager,
      factory: ctx.d.factory,
      enforceHook: ctx.d.enforceHook,
      shadowHook: ctx.d.shadowHook,
      oracle: ctx.d.oracle,
      usde: ctx.d.usde,
      susde: ctx.d.susde,
      enforcePoolId: ctx.d.setup.enforcePoolId,
      shadowPoolId: ctx.d.setup.shadowPoolId,
      allocators: this.w.allocators.map((a) => ({
        address: a.account.address,
        label: a.label,
        enforceVault: a.enforceVault,
        shadowVault: a.shadowVault,
      })),
      createdAt: new Date().toISOString(),
      scenario: this.scenario,
    };
  }

  async recording(): Promise<Recording> {
    const { ctx } = this.w;
    const src = new LiveLogSource(ctx.pub);
    const addrs = [
      ctx.d.poolManager,
      ctx.d.enforceHook,
      ctx.d.shadowHook,
      ctx.d.oracle,
      ctx.d.factory,
      ...this.w.allocators.flatMap((a) => [a.enforceVault, a.shadowVault]),
      ...Object.values(ctx.d.reactive ?? {}).filter((x): x is `0x${string}` => !!x),
    ];
    const logs = await src.getLogs({ address: addrs, fromBlock: this.startBlock });
    const serialized: SerializedLog[] = logs.map(serializeLog);
    const nums = new Set<bigint>([...logs.map((l) => l.blockNumber), ...this.frames.map((f) => BigInt(f.blockNumber))]);
    const blocks = [];
    for (const n of [...nums].sort((a, b) => (a < b ? -1 : 1))) blocks.push({ number: n.toString(), timestamp: await src.getBlockTimestamp(n) });
    return { version: 1, meta: this.meta(), frames: this.frames, logs: serialized, blocks, agent: this.agent };
  }

  async save(path: string) {
    const rec = await this.recording();
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(rec, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 1));
    console.log(`recording: ${path} (${rec.frames.length} frames, ${rec.logs.length} logs)`);
    return rec;
  }
}
