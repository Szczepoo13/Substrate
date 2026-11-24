import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { decodeEventLog, type Abi, type Hex } from "viem";
import { iPoolManagerAbi, navOracleAbi, substrateMandateHookAbi } from "@substrate/abi";
import { actionsByTx, bandAt, replayMandate, type ReplayEvent, type ReplayMandate } from "../src/mandate-replay.ts";
import { REASONS } from "../src/types.ts";

/** the demo's mandate (contracts/script/DeployLib.sol) */
export const DEMO: ReplayMandate = {
  maxDiscountBps: 30,
  premiumTolBps: 10,
  maxExecDeviationBps: 5,
  maxIntraBlockBps: 10,
  minActiveWidth: 30,
  maxActiveWidth: 60,
  activeMarginTicks: 5,
  activeCooldownSec: 4 * 3600,
  baseDriftTicks: 10,
  maxActiveRatio: 12,
  maxLpValue: (1n << 128n) - 1n,
  emaTauSec: 600,
  maxMovePerSecQ: 2 ** 31,
  maxOracleAgeSec: 86_400,
};

interface Log {
  address: string;
  topics: Hex[];
  data: Hex;
  blockNumber: string;
  logIndex: number;
  transactionHash: string;
}
interface Rec {
  meta: { poolManager: string; oracle: string; shadowHook: string; shadowPoolId: string; usde: string; susde: string };
  blocks: { number: string; timestamp: number }[];
  frames: { blockNumber: string; navRate: string; shadow: { tick: number } }[];
  logs: Log[];
}

const rec = JSON.parse(readFileSync(new URL("../../scenarios/recordings/demo.json", import.meta.url), "utf8")) as Rec;
const ts = new Map(rec.blocks.map((b) => [Number(b.number), b.timestamp]));
const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const decode = (abi: Abi, l: Log) => decodeEventLog({ abi, data: l.data, topics: l.topics as [Hex, ...Hex[]] }) as unknown as { eventName: string; args: Record<string, unknown> };

/** The SHADOW pool's own history, in log order, as the replay's inputs; and the SHADOW hook's verdicts on it. */
function shadowHistory() {
  const logs = [...rec.logs].sort((a, b) => Number(a.blockNumber) - Number(b.blockNumber) || a.logIndex - b.logIndex);
  const moves: { tx: string; owner: string; salt: "base" | "active"; liquidityDelta: bigint }[] = [];
  const raw: (ReplayEvent | { kind: "verdict"; v: Record<string, unknown> })[] = [];
  for (const l of logs) {
    const block = Number(l.blockNumber);
    const t = ts.get(block);
    assert.ok(t !== undefined, `timestamp for block ${block}`);
    if (eq(l.address, rec.meta.poolManager) && eq(l.topics[1], rec.meta.shadowPoolId)) {
      const e = decode(iPoolManagerAbi as Abi, l);
      if (e.eventName === "Swap") raw.push({ kind: "swap", block, ts: t, tick: Number(e.args.tick) });
      if (e.eventName === "ModifyLiquidity") {
        const salt = BigInt(e.args.salt as Hex) === 0n ? "base" : "active";
        const m = { tx: l.transactionHash, owner: String(e.args.sender).toLowerCase(), salt, liquidityDelta: BigInt(e.args.liquidityDelta as bigint) } as const;
        moves.push(m);
        raw.push({ kind: "modify", block, ts: t, logIndex: l.logIndex, tickLower: Number(e.args.tickLower), tickUpper: Number(e.args.tickUpper), action: "REBALANCE", ...m });
      }
    } else if (eq(l.address, rec.meta.oracle)) {
      const e = decode(navOracleAbi as Abi, l);
      if (e.eventName === "NavCheckpoint") raw.push({ kind: "nav", block, ts: t, rate: BigInt(e.args.rate as bigint) });
    } else if (eq(l.address, rec.meta.shadowHook)) {
      const e = decode(substrateMandateHookAbi as Abi, l);
      if (e.eventName === "HookVerdict") raw.push({ kind: "verdict", v: e.args });
    }
  }
  const actions = actionsByTx(moves);
  const events: ReplayEvent[] = [];
  const verdicts: Record<string, unknown>[] = [];
  for (const x of raw) {
    if (x.kind === "verdict") verdicts.push(x.v);
    else if (x.kind === "modify") events.push({ ...x, action: actions.get(`${x.tx}|${x.owner}`) ?? "REBALANCE" });
    else events.push(x);
  }
  return { events, verdicts };
}

test("replay engine reproduces every SHADOW HookVerdict of the demo, field for field", () => {
  const { events, verdicts } = shadowHistory();
  // the pool's state when the recording starts: the tick of the first frame, a NAV set at that frame
  const f0 = rec.frames[0];
  const firstTs = Math.min(...events.map((e) => e.ts));
  const yieldIsCurrency1 = rec.meta.usde.toLowerCase() < rec.meta.susde.toLowerCase();
  const out = replayMandate(events, DEMO, { yieldIsCurrency1, init: { tick: f0.shadow.tick, rate: BigInt(f0.navRate), lastUpdate: firstTs } });

  assert.ok(verdicts.length >= 15, `the recording has the twin's verdicts (${verdicts.length})`);
  assert.equal(out.length, verdicts.length, "one verdict per checked move");
  let rejected = 0;
  out.forEach((r, i) => {
    const h = verdicts[i];
    const where = `#${i} block ${r.block} ${r.op} ${r.salt} [${r.tickLower}, ${r.tickUpper})`;
    assert.equal(r.approved, h.approved, `${where}: approved (engine ${r.reason ?? "ok"}, hook ${REASONS[Number(h.reason)]})`);
    if (!r.approved) {
      rejected++;
      assert.equal(r.reason, REASONS[Number(h.reason)], `${where}: reason`);
    }
    assert.equal(r.tick, Number(h.tick), `${where}: tick`);
    assert.equal(r.prevClose, Number(h.prevClose), `${where}: prevClose`);
    assert.equal(r.ema, Number(h.ema), `${where}: ema`);
    assert.equal(r.navTick, Number(h.navTick), `${where}: navTick`);
  });
  assert.ok(rejected >= 4, `the demo's refusals are in it (${rejected})`);
});

test("actionsByTx: a base move is a rebase, removes alone are the owner's exit", () => {
  const a = actionsByTx([
    { tx: "0x1", owner: "v", salt: "active", liquidityDelta: -5n },
    { tx: "0x1", owner: "v", salt: "active", liquidityDelta: 7n },
    { tx: "0x2", owner: "v", salt: "base", liquidityDelta: -5n },
    { tx: "0x2", owner: "v", salt: "base", liquidityDelta: 9n },
    { tx: "0x3", owner: "v", salt: "base", liquidityDelta: -5n },
    { tx: "0x3", owner: "v", salt: "active", liquidityDelta: -5n },
    { tx: "0x4", owner: "v", salt: "active", liquidityDelta: 0n },
  ]);
  assert.equal(a.get("0x1|v"), "REBALANCE");
  assert.equal(a.get("0x2|v"), "REBASE");
  assert.equal(a.get("0x3|v"), "OWNER_EXIT");
  assert.equal(a.get("0x4|v"), undefined, "a poke decides nothing");
});

test("bandAt: NAV exactly on a tick has no ceiling step (MandateLib.navTicks)", () => {
  // rate 1e18: price 1, sqrt price exactly 2^96 = getSqrtPriceAtTick(0), so navFloor = navCeil = 0
  assert.deepEqual(bandAt(10n ** 18n, DEMO, true), { bandLo: -10, bandHi: 30, navTick: 0 });
  assert.deepEqual(bandAt(10n ** 18n, DEMO, false), { bandLo: -30, bandHi: 10, navTick: 0 });
  // a NAV strictly inside a tick rounds the band outward: the upper edge is the ceiling + the tolerance
  const b = bandAt(1_257_573_474_185_297_721n, DEMO, true);
  assert.equal(b.bandHi - b.navTick, 31);
  assert.equal(b.navTick - b.bandLo, 10);
});

for (const [name, lo, hi] of [
  ["a stacked range", -21, 19],
  ["a stacked range that also leaves the price out (NOT_CONTAINED first)", 80, 120],
] as const)
test(`${name} is refused and never recorded, in both modes (R9)`, () => {
  const init = { tick: 0, rate: 10n ** 18n, lastUpdate: 0, lastTs: 0, lastBlock: 0 };
  const mv = (block: number, lo: number, hi: number, d: bigint): ReplayEvent => ({
    kind: "modify",
    block,
    ts: block * 12,
    tx: `0x${block.toString(16)}`,
    logIndex: 0,
    owner: "0xa",
    tickLower: lo,
    tickUpper: hi,
    liquidityDelta: d,
    salt: "active",
    action: "REBALANCE",
  });
  const v = replayMandate(
    [
      mv(1, -20, 20, 10n ** 18n), // the vault's range
      mv(2, lo, hi, 10n ** 18n), // a second one while the first is live: stacked
      mv(3, -20, 20, -(10n ** 18n)), // the first range removed
      mv(1300, -22, 18, 10n ** 18n), // 4 h later: a new range, nothing live left behind
    ],
    DEMO,
    { yieldIsCurrency1: true, init, checkValue: false },
  );
  assert.equal(v[1].approved, false);
  // had the stacked range been recorded (and added), it would still be live here and this would be stacked too
  assert.equal(v[3].approved, true, `refused: ${v[3].reason}`);
});
