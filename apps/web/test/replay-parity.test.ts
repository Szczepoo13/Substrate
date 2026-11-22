import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { decodeEventLog, type Abi, type Address, type Hex } from "viem";
import { iPoolManagerAbi, mandateVaultAbi, navOracleAbi, substrateMandateHookAbi } from "@substrate/abi";
import { Chain, type World, type WorldState } from "../src/lib/playground/engine.ts";
import { play, type Range, type When } from "../src/lib/playground/scenario.ts";
import { actionsByTx, replayRun, type ReplayEvent, type ReplayMandate } from "@adh/mandate-replay.ts";
import { REASONS } from "@adh/types.ts";

// Differential test of the Mandate Replay engine against the real bytecode: the playground world (the compiled
// PoolManager, both hooks, the vaults), pushed and rebalanced around every boundary of the price rules. The SHADOW
// hook executes everything and emits a HookVerdict per checked move; the engine, fed only the pool's events, must
// give the same verdict, reason, tick, prevClose, EMA and NAV tick.

const dir = new URL("../../../contracts/deployments/", import.meta.url);
const world = JSON.parse(readFileSync(new URL("playground-world.json", dir), "utf8")) as World;
const state = JSON.parse(readFileSync(new URL("playground-state.json", dir), "utf8")) as WorldState;
const HOOK = substrateMandateHookAbi as Abi;
const VAULT = mandateVaultAbi as Abi;
const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const RANGES: Range[] = ["cover", "chase"];
/** each rule's edge: 10 bps inside a block, 5 bps from the memory the next block, the band at +30 / -10, and a
 *  push that has held. PARITY_FULL=1 runs every push in 0-31 x every timing x both ranges (about 150 s). */
const GRID: [number, When][] = process.env.PARITY_FULL
  ? [0, 3, 4, 5, 6, 7, 9, 10, 11, 12, 20, 29, 30, 31].flatMap((p) => (["same", "next", "10min", "30min"] as When[]).map((w): [number, When] => [p, w]))
  : [
      ...[0, 9, 10, 11, 12].map((p): [number, When] => [p, "same"]),
      ...[0, 4, 5, 6, 7, 29, 30, 31, -10, -11].map((p): [number, When] => [p, "next"]),
      [5, "10min"],
      [28, "30min"],
      [31, "30min"],
    ];

async function initialState(c: Chain) {
  const id = world.shadowPoolId;
  const m = await c.read<Record<string, number | bigint>>(world.shadowHook, HOOK, "getMandate", [id]);
  const mandate: ReplayMandate = {
    maxDiscountBps: Number(m.maxDiscountBps),
    premiumTolBps: Number(m.premiumTolBps),
    maxExecDeviationBps: Number(m.maxExecDeviationBps),
    maxIntraBlockBps: Number(m.maxIntraBlockBps),
    minActiveWidth: Number(m.minActiveWidth),
    maxActiveWidth: Number(m.maxActiveWidth),
    activeMarginTicks: Number(m.activeMarginTicks),
    activeCooldownSec: Number(m.activeCooldown),
    baseDriftTicks: Number(m.baseDriftTicks),
    maxActiveRatio: Number(m.maxActiveRatio),
    maxLpValue: BigInt(m.maxLpValue),
    emaTauSec: Number(m.emaTauSec),
    maxMovePerSecQ: Number(m.maxMovePerSecQ),
    maxOracleAgeSec: Number(m.maxOracleAge),
  };
  const mem = await c.read<{ emaQ: bigint; prevCloseTick: number; lastTs: number; lastBlock: bigint }>(world.shadowHook, HOOK, "priceMemory", [id]);
  const snap = await c.read<{ tick: number }>(world.shadowHook, HOOK, "snapshot", [id]);
  const oracle = await c.read<Address>(world.shadowHook, HOOK, "getOracle", [id]);
  const rate = await c.read<bigint>(oracle, navOracleAbi as Abi, "rate");
  const lastUpdate = await c.read<bigint>(oracle, navOracleAbi as Abi, "lastUpdate");
  const yieldIsCurrency1 = await c.read<boolean>(world.shadowHook, HOOK, "yieldIsCurrency1", [id]);
  const vs = await c.read<readonly [number, number, number, number, bigint, bigint]>(world.shadowHook, HOOK, "vaultState", [id, world.shadowVault]);
  const [base, active] = await c.read<readonly [bigint, bigint]>(world.shadowVault, VAULT, "positions");
  const owner = world.shadowVault.toLowerCase();
  return {
    mandate,
    oracle,
    yieldIsCurrency1,
    init: {
      tick: Number(snap.tick),
      rate,
      lastUpdate: Number(lastUpdate),
      emaQ: BigInt(mem.emaQ),
      prevClose: Number(mem.prevCloseTick),
      lastTs: Number(mem.lastTs),
      lastBlock: Number(mem.lastBlock),
      positions: [
        { owner, tickLower: Number(vs[0]), tickUpper: Number(vs[1]), salt: "base" as const, liquidity: base },
        { owner, tickLower: Number(vs[2]), tickUpper: Number(vs[3]), salt: "active" as const, liquidity: active },
      ],
      vaults: [{ owner, baseL: Number(vs[0]), baseU: Number(vs[1]), activeL: Number(vs[2]), activeU: Number(vs[3]), lastActiveChange: Number(vs[4]) }],
    },
  };
}

test("replay engine matches the SHADOW hook's bytecode across every boundary of the price rules", async () => {
  let compared = 0;
  const reasons = new Map<string, number>();
  for (const [pushBps, when] of GRID) {
    {
      for (const range of RANGES) {
        const c = await Chain.create(world, state);
        const s0 = await initialState(c);
        c.record = true;
        await play(c, world, { pushBps, when, range });

        const raw: (ReplayEvent | { kind: "verdict"; v: Record<string, unknown> })[] = [];
        const moves: { tx: string; owner: string; salt: "base" | "active"; liquidityDelta: bigint }[] = [];
        for (const l of c.recorded) {
          const block = Number(l.block);
          const ts = Number(l.ts);
          const tx = String(l.tx);
          if (eq(l.address, world.poolManager) && eq(l.topics[1] ?? "0x", world.shadowPoolId)) {
            const e = decodeEventLog({ abi: iPoolManagerAbi as Abi, data: l.data, topics: l.topics as [Hex, ...Hex[]] }) as unknown as { eventName: string; args: Record<string, unknown> };
            if (e.eventName === "Swap") raw.push({ kind: "swap", block, ts, tick: Number(e.args.tick) });
            if (e.eventName === "ModifyLiquidity") {
              const m = { tx, owner: String(e.args.sender).toLowerCase(), salt: BigInt(e.args.salt as Hex) === 0n ? ("base" as const) : ("active" as const), liquidityDelta: e.args.liquidityDelta as bigint };
              moves.push(m);
              raw.push({ kind: "modify", block, ts, logIndex: l.logIndex, tickLower: Number(e.args.tickLower), tickUpper: Number(e.args.tickUpper), action: "REBALANCE", ...m });
            }
          } else if (eq(l.address, s0.oracle)) {
            const e = decodeEventLog({ abi: navOracleAbi as Abi, data: l.data, topics: l.topics as [Hex, ...Hex[]] }) as unknown as { eventName: string; args: Record<string, unknown> };
            if (e.eventName === "NavCheckpoint") raw.push({ kind: "nav", block, ts, rate: e.args.rate as bigint });
          } else if (eq(l.address, world.shadowHook)) {
            const e = decodeEventLog({ abi: HOOK, data: l.data, topics: l.topics as [Hex, ...Hex[]] }) as unknown as { eventName: string; args: Record<string, unknown> };
            if (e.eventName === "HookVerdict") raw.push({ kind: "verdict", v: e.args });
          }
        }
        const actions = actionsByTx(moves);
        const events: ReplayEvent[] = [];
        const hook: Record<string, unknown>[] = [];
        for (const x of raw) {
          if (x.kind === "verdict") hook.push(x.v);
          else if (x.kind === "modify") events.push({ ...x, action: actions.get(`${x.tx}|${x.owner}`) ?? "REBALANCE" });
          else events.push(x);
        }
        const run = replayRun(events, s0.mandate, { yieldIsCurrency1: s0.yieldIsCurrency1, init: s0.init });
        const out = run.verdicts;
        const where = `push ${pushBps} ${when} ${range}`;
        // the full price memory, not just the floored EMA the events carry: equal to the bit with the hook's storage
        const mem = await c.read<{ emaQ: bigint; prevCloseTick: number; lastTs: number; lastBlock: bigint }>(world.shadowHook, HOOK, "priceMemory", [world.shadowPoolId]);
        assert.deepEqual(
          [run.memory.emaQ, run.memory.prevClose, run.memory.lastTs, run.memory.lastBlock],
          [BigInt(mem.emaQ), Number(mem.prevCloseTick), Number(mem.lastTs), Number(mem.lastBlock)],
          `${where}: price memory (Q32.32)`,
        );
        assert.equal(out.length, hook.length, `${where}: one verdict per checked move`);
        out.forEach((r, i) => {
          const h = hook[i];
          const hookReason = h.approved ? undefined : REASONS[Number(h.reason)];
          assert.equal(r.approved, h.approved, `${where} #${i}: approved (engine ${r.reason ?? "ok"}, hook ${hookReason ?? "ok"})`);
          assert.equal(r.reason, hookReason, `${where} #${i}: reason`);
          assert.deepEqual([r.tick, r.prevClose, r.ema, r.navTick], [h.tick, h.prevClose, h.ema, h.navTick].map(Number), `${where} #${i}: snapshot`);
          reasons.set(r.reason ?? "approved", (reasons.get(r.reason ?? "approved") ?? 0) + 1);
          compared++;
        });
      }
    }
  }
  // the grid reaches every price rule and both outcomes, or it isn't testing the boundaries
  for (const k of ["approved", "EXEC_DEVIATION", "INTRA_BLOCK", "OUT_OF_BAND", "NOT_CONTAINED"]) assert.ok((reasons.get(k) ?? 0) > 0, `the grid hits ${k}`);
  assert.ok(compared >= GRID.length * RANGES.length, `compared ${compared} verdicts`);
  console.log(`  ${compared} verdicts compared: ${[...reasons].map(([k, n]) => `${k} ${n}`).join(", ")}`);
});
