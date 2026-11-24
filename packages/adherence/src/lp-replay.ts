/**
 * Mandate Replay on a real pool: every move of the pool's most active real LPs, run through the hook's rules.
 *
 *   tsx src/lp-replay.ts --pool 0x109830a1AAaD605BbF02a9dFA7B0B92EC2FB7dAa --nav wsteth --days 30
 *
 * Data: src/lp-data.ts (Swap / Mint / Burn logs, NAV every ~6 h; cached). A "move" is one LP's liquidity changes in one
 * transaction: a mint (with or without burns) is checked, as the hook checks every add; burns alone are the LP's own
 * exit, never checked. Two separate answers:
 *   price rules (band around NAV, price memory, movement inside the block): do not depend on the range's shape. For
 *     each held-back move, how long until the same move would have passed (probes every 12 s, up to an hour).
 *   range rules (the range covers price, memory and NAV with the margin; its width): depend entirely on the mandate a
 *     curator writes, so they're reported for one example preset and kept apart.
 * The engine is src/mandate-replay.ts, which reproduces the hook's bytecode verdict for verdict (tests).
 * Block timestamps: 12 s per block back from the reference block, as in backtest.ts.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import type { Hex } from "viem";
import { loadPoolData, poolTokens, SUSDE, TOPIC, WSTETH } from "./lp-data.ts";
import { actionsByTx, replayRun, type ReplayEvent, type ReplayMandate } from "./mandate-replay.ts";
import { encodeBuilderInput } from "./builder-input.ts";

const args = process.argv.slice(2);
const opt = (n: string, d?: string) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const POOL = (opt("--pool") ?? "0x109830a1AAaD605BbF02a9dFA7B0B92EC2FB7dAa") as Hex;
const NAV = (opt("--nav", "wsteth") as "wsteth" | "susde") ?? "wsteth";
const DAYS = Number(opt("--days", "30"));
const TOP = Number(opt("--top", "8"));
const RPC = opt("--rpc", process.env.MAINNET_RPC_URL ?? "https://eth.drpc.org")!;
/** sensitivity: tighter price rules than the demo's (e.g. --exec 2 --intra 3); the output file says which were used */
const EXEC = opt("--exec");
const INTRA = opt("--intra");
/** the v3 NonfungiblePositionManager holds every NFT position of many users: not one manager */
const NPM = "0xc36442b4a4522e871399cd717abdd847ab11fe88";
const WARMUP_SEC = 3600; // the price memory starts at the first swap; moves in its first hour aren't scored

/** the demo's price rules; range rules of an example "LST vault" mandate (a curator's choice) */
export const LST_MANDATE: ReplayMandate = {
  maxDiscountBps: 30,
  premiumTolBps: 10,
  maxExecDeviationBps: 5,
  maxIntraBlockBps: 10,
  minActiveWidth: 10,
  maxActiveWidth: 2000,
  activeMarginTicks: 5,
  activeCooldownSec: 0,
  baseDriftTicks: 10,
  maxActiveRatio: 12,
  maxLpValue: (1n << 128n) - 1n,
  emaTauSec: 600,
  maxMovePerSecQ: 2 ** 31,
  maxOracleAgeSec: 86_400,
};
const PRICE_RULES = new Set(["ORACLE_STALE", "OUT_OF_BAND", "EXEC_DEVIATION", "INTRA_BLOCK"]);
const M: ReplayMandate = {
  ...LST_MANDATE,
  ...(EXEC ? { maxExecDeviationBps: Number(EXEC) } : {}),
  ...(INTRA ? { maxIntraBlockBps: Number(INTRA) } : {}),
};

const int24 = (h: string) => Number(BigInt.asIntN(24, BigInt(h)));
const word = (data: Hex, i: number) => `0x${data.slice(2 + 64 * i, 2 + 64 * (i + 1))}`;
const pct = (n: number, d: number) => (d ? Math.round((1000 * n) / d) / 10 : 0);
const pctile = (xs: number[], p: number) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.round(p * (s.length - 1)))];
};

async function main() {
  const d = await loadPoolData(POOL, NAV, DAYS, RPC);
  const tsOf = (b: number) => d.refTs - (d.refBlock - b) * 12;
  // which side the yield token is on decides which way a discount moves the tick: read it from the pool
  const [token0, token1] = d.token0 && d.token1 ? [d.token0, d.token1] : await poolTokens(POOL, RPC);
  const yieldToken = (NAV === "wsteth" ? WSTETH : SUSDE).toLowerCase();
  if (token0.toLowerCase() !== yieldToken && token1.toLowerCase() !== yieldToken) throw new Error(`the pool's tokens (${token0}, ${token1}) don't include the ${NAV} NAV's token`);
  const yieldIsCurrency1 = token1.toLowerCase() === yieldToken;

  const swaps: ReplayEvent[] = [];
  const moves: { owner: string; block: number; ts: number; tx: string; logIndex: number; tickLower: number; tickUpper: number; delta: bigint }[] = [];
  for (const l of d.logs) {
    if (l.t[0] === TOPIC.swap) swaps.push({ kind: "swap", block: l.b, ts: tsOf(l.b), tick: int24(word(l.d, 4)) });
    else {
      const mint = l.t[0] === TOPIC.mint;
      const amount = BigInt(word(l.d, mint ? 1 : 0));
      if (amount === 0n) continue; // burn(0): fee collection
      moves.push({ owner: `0x${l.t[1].slice(-40)}`.toLowerCase(), block: l.b, ts: tsOf(l.b), tx: l.tx, logIndex: l.i, tickLower: int24(l.t[2]), tickUpper: int24(l.t[3]), delta: mint ? amount : -amount });
    }
  }
  const navs: ReplayEvent[] = d.navs.map((n) => ({ kind: "nav", block: n.block, ts: tsOf(n.block), rate: BigInt(n.rate) }));
  const t0 = (swaps[0] as { ts: number }).ts;

  // the most active managers by moves that add liquidity (the NFT manager is many users, left out)
  const adds = new Map<string, number>();
  for (const x of moves) if (x.delta > 0n && x.owner !== NPM) adds.set(x.owner, (adds.get(x.owner) ?? 0) + 1);
  const owners = [...adds.entries()].sort((a, b) => b[1] - a[1]).slice(0, TOP).map(([o]) => o);

  const order = (e: ReplayEvent & { logIndex?: number }) => ("logIndex" in e && e.logIndex !== undefined ? e.logIndex : e.kind === "probe" ? -1 : 0);
  const sortEvents = (ev: ReplayEvent[]) =>
    ev.sort((a, b) => a.block - b.block || order(a as never) - order(b as never));
  const firstSwap = swaps[0] as { tick: number };
  const init = { tick: firstSwap.tick, rate: BigInt(d.navs[0].rate), lastUpdate: tsOf(d.navs[0].block), lastTs: t0, lastBlock: (swaps[0] as { block: number }).block - 1 };

  // the mandate builder's input: every swap and NAV read once, with all these managers' moves, in the same order each
  // manager's run below sees them (a stable sort of the same list, so filtering one manager out gives its own run)
  const allMoves: ReplayEvent[] = [];
  for (const owner of owners) {
    const mine = moves.filter((x) => x.owner === owner);
    const actions = actionsByTx(mine.map((x) => ({ tx: x.tx, owner, salt: "active" as const, liquidityDelta: x.delta })));
    for (const x of mine) allMoves.push({ kind: "modify", block: x.block, ts: x.ts, tx: x.tx, logIndex: x.logIndex, owner, tickLower: x.tickLower, tickUpper: x.tickUpper, liquidityDelta: x.delta, salt: "active", action: actions.get(`${x.tx}|${owner}`) ?? "REBALANCE" });
  }
  const swapAll = d.logs.filter((l) => l.t[0] === TOPIC.swap).map((l): ReplayEvent & { logIndex: number } => ({ kind: "swap", block: l.b, ts: tsOf(l.b), tick: int24(word(l.d, 4)), logIndex: l.i }));
  const builderDir = new URL("../data/builder/", import.meta.url).pathname;
  mkdirSync(builderDir, { recursive: true });
  if (!EXEC && !INTRA)
    writeFileSync(
      `${builderDir}lp-replay-${NAV}.json`,
      JSON.stringify(
        encodeBuilderInput(
          { name: `lp-replay-${NAV}`, label: `Uniswap v3 ${NAV === "wsteth" ? "wstETH/WETH" : NAV}, the ${owners.length} most active managers, ${DAYS} days`, yieldIsCurrency1, init, scoreFrom: t0 + WARMUP_SEC, split: 0 },
          sortEvents([...navs, ...swapAll, ...allMoves]),
        ),
      ),
    );

  const results = [];
  for (const owner of owners) {
    const mine = moves.filter((x) => x.owner === owner);
    const actions = actionsByTx(mine.map((x) => ({ tx: x.tx, owner, salt: "active" as const, liquidityDelta: x.delta })));
    // swap logs carry their own index; the owner's moves keep theirs, so each lands where it happened in the block
    const swapEv = d.logs.filter((l) => l.t[0] === TOPIC.swap).map((l): ReplayEvent & { logIndex: number } => ({ kind: "swap", block: l.b, ts: tsOf(l.b), tick: int24(word(l.d, 4)), logIndex: l.i }));
    const moveEv = mine.map((x): ReplayEvent => ({ kind: "modify", block: x.block, ts: x.ts, tx: x.tx, logIndex: x.logIndex, owner, tickLower: x.tickLower, tickUpper: x.tickUpper, liquidityDelta: x.delta, salt: "active", action: actions.get(`${x.tx}|${owner}`) ?? "REBALANCE" }));
    const base = sortEvents([...navs, ...swapEv, ...moveEv]);
    const run1 = replayRun(base, M, { yieldIsCurrency1, init, checkValue: false, checkStructure: false });

    // one move = one transaction: held back if any checked change in it is (the hook would revert the whole unlock)
    const byTx = new Map<string, { ts: number; block: number; price?: string; range?: string; width: number; execGap: number; navGap: number; intra: number }>();
    for (const v of run1.verdicts) {
      if (v.ts < t0 + WARMUP_SEC) continue;
      const m = byTx.get(v.tx) ?? { ts: v.ts, block: v.block, width: v.tickUpper - v.tickLower, execGap: Math.abs(v.prevClose - v.ema), navGap: Math.abs(v.tick - v.navTick), intra: Math.abs(v.tick - v.prevClose) };
      if (v.reason && PRICE_RULES.has(v.reason)) m.price ??= v.reason;
      else if (v.reason) m.range ??= v.reason;
      byTx.set(v.tx, m);
    }
    const all = [...byTx.values()];
    const held = all.filter((m) => m.price);

    // how long until each held-back move would have passed the price rules: probes every 12 s for an hour
    const probes: ReplayEvent[] = [];
    held.forEach((m, id) => {
      for (let k = 1; k <= 300; k++) probes.push({ kind: "probe", block: m.block + k, ts: m.ts + 12 * k, id });
    });
    const run2 = replayRun(sortEvents([...base, ...probes]), M, { yieldIsCurrency1, init, checkValue: false, checkStructure: false });
    const firstPass = new Map<number, number>();
    for (const p of run2.probes) if (!p.reason && !firstPass.has(p.id)) firstPass.set(p.id, p.ts);
    const waits = held.flatMap((m, id) => (firstPass.has(id) ? [firstPass.get(id)! - m.ts] : []));
    const unresolved = held.length - waits.length; // still held back an hour later

    const reasons: Record<string, number> = {};
    for (const m of held) reasons[m.price!] = (reasons[m.price!] ?? 0) + 1;
    const rangeReasons: Record<string, number> = {};
    for (const m of all) if (!m.price && m.range) rangeReasons[m.range] = (rangeReasons[m.range] ?? 0) + 1;
    results.push({
      owner,
      moves: all.length,
      medianWidth: pctile(all.map((m) => m.width), 0.5),
      heldByPriceRules: held.length,
      heldPct: pct(held.length, all.length),
      byReason: reasons,
      waitSec: { median: pctile(waits, 0.5), p90: pctile(waits, 0.9), max: waits.length ? Math.max(...waits) : 0, unresolvedAfter1h: unresolved },
      passPriceRefusedByRangeRules: all.filter((m) => !m.price && m.range).length,
      // how close the moves came to the price rules (ticks ~ bps): the largest gap seen at a move
      maxGaps: { closeVsMemory: Math.max(0, ...all.map((m) => m.execGap)), priceVsNav: Math.max(0, ...all.map((m) => m.navGap)), insideBlock: Math.max(0, ...all.map((m) => m.intra)) },
      rangeReasons,
    });
  }

  const moveCount = results.reduce((a, r) => a + r.moves, 0);
  const heldCount = results.reduce((a, r) => a + r.heldByPriceRules, 0);
  const out = {
    pool: POOL,
    nav: NAV,
    days: DAYS,
    fromBlock: d.fromBlock,
    toBlock: d.toBlock,
    swaps: swaps.length,
    note: "block timestamps approximated at 12 s per block; moves in the price memory's first hour not scored; the NFT position manager (many users) left out",
    mandate: { ...M, maxLpValue: M.maxLpValue.toString() },
    totals: { managers: results.length, moves: moveCount, heldByPriceRules: heldCount, heldPct: pct(heldCount, moveCount) },
    managers: results,
  };
  const dir = new URL("../data/", import.meta.url).pathname;
  mkdirSync(dir, { recursive: true });
  const file = EXEC || INTRA ? `lp-replay-${NAV}-exec${M.maxExecDeviationBps}-intra${M.maxIntraBlockBps}.json` : `lp-replay-${NAV}.json`;
  writeFileSync(`${dir}${file}`, JSON.stringify(out, null, 2));

  const fmt = (s: number) => (s >= 60 ? `${Math.round(s / 60)} min` : `${s} s`);
  console.log(`\n${POOL} (${NAV}), ${DAYS} days, ${swaps.length} swaps; the ${results.length} most active managers\n`);
  console.log("| manager | moves | median width | held back by the price rules | why | wait (median / p90 / max) | refused by the range rules |");
  console.log("|---|---|---|---|---|---|---|");
  for (const r of results) {
    console.log(`| \`${r.owner.slice(0, 10)}…\` | ${r.moves} | ${r.medianWidth} | ${r.heldByPriceRules} (${r.heldPct}%) | ${Object.entries(r.byReason).map(([k, n]) => `${k} ${n}`).join(", ") || "–"} | ${r.heldByPriceRules ? `${fmt(r.waitSec.median)} / ${fmt(r.waitSec.p90)} / ${fmt(r.waitSec.max)}${r.waitSec.unresolvedAfter1h ? `, ${r.waitSec.unresolvedAfter1h} still held after 1 h` : ""}` : "–"} | ${r.passPriceRefusedByRangeRules} |`);
  }
  console.log(`\nall: ${moveCount} moves, ${heldCount} (${out.totals.heldPct}%) held back by the price rules -> data/${file}`);
}

await main();
