/**
 * Mandate Replay of one vault over one block window on any chain: what the hook's price rules would have said about
 * each of its liquidity moves, the exploit's included. For historical incidents (Gamma, Arbitrum, 04.01.2024) and
 * live managed vaults.
 *
 *   tsx src/incident-replay.ts --name gamma-gdai --pool 0x9f93... --owner 0x3398... --from 156875329 --to 166876500 \
 *       --nav erc4626:0xd85E038593d7A098614721EaE955EC2022B9B91B --mark 0x6116...,0xbbc0... --split 1704339037
 *
 *   --nav    erc4626:<vault>   convertToAssets(1e18) of the yield token, read on the same chain (archive eth_call)
 *            const             1.0 (a stablecoin pair)
 *            file:<path>       a [[unixTs, rateWei], ...] series (e.g. mainnet stEthPerToken for an L2 wstETH pool)
 *   --mark   the incident's transactions (reported one by one)
 *   --split  unix time of the incident: moves before it are the vault's ordinary work (the cost of the rules)
 *   ARBITRUM_RPC_URL (or --call-rpc): archive eth_call and block headers; LOGS_RPC_URL (or --logs-rpc): wide eth_getLogs.
 *   Logs carry their block's real timestamp (blockTimestamp, else the header): Arbitrum makes ~4 blocks a second.
 *
 * Price rules only (band, price memory, movement inside the block): a vault that isn't shaped like a mandate vault
 * fails the range rules by construction, so those aren't scored. Output: data/incidents/<name>.json.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { actionsByTx, replayRun, type ReplayEvent, type ReplayMandate } from "./mandate-replay.ts";

const a = process.argv.slice(2);
const opt = (n: string, d?: string) => (a.includes(n) ? a[a.indexOf(n) + 1] : d);
const NAME = opt("--name")!;
const POOL = opt("--pool")!.toLowerCase();
const OWNER = opt("--owner")!.toLowerCase();
const FROM = Number(opt("--from"));
const TO = Number(opt("--to"));
const NAV = opt("--nav", "const")!;
const MARK = (opt("--mark", "") ?? "").toLowerCase().split(",").filter(Boolean);
const SPLIT = Number(opt("--split", "0"));
const CALL_RPC = opt("--call-rpc", process.env.ARBITRUM_RPC_URL);
const LOGS_RPC = opt("--logs-rpc", process.env.LOGS_RPC_URL ?? "https://arbitrum.gateway.tenderly.co")!;
const NAV_STEP = Number(opt("--nav-step", "7200")); // blocks between NAV reads (~30 min on Arbitrum)
if (!NAME || !POOL || !OWNER || !FROM || !TO) throw new Error("--name --pool --owner --from --to are required");

/** the demo's price rules (band 30 below / 10 above the reference, 5 bps memory, 10 bps in-block) */
export const PRICE_RULES_MANDATE: ReplayMandate = {
  maxDiscountBps: 30,
  premiumTolBps: 10,
  maxExecDeviationBps: 5,
  maxIntraBlockBps: 10,
  minActiveWidth: 1,
  maxActiveWidth: 1_000_000,
  activeMarginTicks: 0,
  activeCooldownSec: 0,
  baseDriftTicks: 10,
  maxActiveRatio: 12,
  maxLpValue: (1n << 128n) - 1n,
  emaTauSec: 600,
  maxMovePerSecQ: 2 ** 31,
  maxOracleAgeSec: 86_400,
};
const PRICE = new Set(["ORACLE_STALE", "OUT_OF_BAND", "EXEC_DEVIATION", "INTRA_BLOCK"]);
const T = {
  swap: "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67",
  mint: "0x7a53080ba414158be7ec69b987b5fb7d07dee101fe85488f0853ae16239d0bde",
  burn: "0x0c396cd989a39f4459b5fa1aed6a9a8dcdbc45908acfd67e028cd568da98982c",
};
type Log = { b: number; ts: number; i: number; tx: string; t: string[]; d: string };

async function rpc(url: string, method: string, params: unknown[]): Promise<unknown> {
  for (let k = 0; ; k++) {
    try {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
      const j = (await r.json()) as { result?: unknown; error?: { message?: string } };
      if (j.error) throw new Error(j.error.message ?? JSON.stringify(j.error));
      return j.result;
    } catch (e) {
      if (k >= 5) throw e;
      await new Promise((s) => setTimeout(s, 1500 * (k + 1)));
    }
  }
}
const hex = (n: number | bigint) => `0x${n.toString(16)}`;
const headerTs = new Map<number, number>();
async function blockTs(b: number): Promise<number> {
  if (!headerTs.has(b)) {
    if (!CALL_RPC) throw new Error("set ARBITRUM_RPC_URL (or --call-rpc) for block headers");
    const h = (await rpc(CALL_RPC, "eth_getBlockByNumber", [hex(b), false])) as { timestamp: string };
    headerTs.set(b, Number(h.timestamp));
  }
  return headerTs.get(b)!;
}

const CACHE = new URL("../data/cache/", import.meta.url).pathname;
async function poolLogs(): Promise<Log[]> {
  const file = `${CACHE}incident-${POOL}-${FROM}-${TO}.json`;
  if (existsSync(file)) return (JSON.parse(readFileSync(file, "utf8")) as Log[]).map((l) => ({ ...l, tx: l.tx.toLowerCase() }));
  const out: Log[] = [];
  let x = FROM;
  let chunk = 1_000_000;
  while (x <= TO) {
    const y = Math.min(TO, x + chunk - 1);
    let res: { blockNumber: string; blockTimestamp?: string; logIndex: string; transactionHash: string; topics: string[]; data: string }[];
    try {
      res = (await rpc(LOGS_RPC, "eth_getLogs", [{ address: POOL, topics: [[T.swap, T.mint, T.burn]], fromBlock: hex(x), toBlock: hex(y) }])) as typeof res;
    } catch {
      if (chunk <= 100) throw new Error(`logs ${x}..${y} keep failing on ${LOGS_RPC}`);
      chunk = Math.floor(chunk / 4);
      continue;
    }
    if (res.length >= 10_000 && chunk > 100) {
      chunk = Math.floor(chunk / 4);
      continue;
    }
    for (const l of res) out.push({ b: Number(l.blockNumber), ts: Number(l.blockTimestamp ?? 0), i: Number(l.logIndex), tx: l.transactionHash.toLowerCase(), t: l.topics, d: l.data });
    x = y + 1;
    if (res.length < 2000) chunk = Math.min(1_000_000, chunk * 2);
    process.stdout.write(`\r  logs up to ${y}: ${out.length}   `);
  }
  process.stdout.write("\n");
  // a log without a timestamp gets its block header's (some endpoints leave blockTimestamp out or 0)
  for (const l of out) if (!l.ts) l.ts = await blockTs(l.b);
  out.sort((p, q) => p.b - q.b || p.i - q.i);
  mkdirSync(CACHE, { recursive: true });
  writeFileSync(file, JSON.stringify(out));
  return out;
}

async function navSeries(): Promise<[number, bigint][]> {
  if (NAV === "const") return [[0, 10n ** 18n]];
  if (NAV.startsWith("file:")) return (JSON.parse(readFileSync(NAV.slice(5), "utf8")) as [number, string][]).map(([t, r]) => [t, BigInt(r)]);
  if (NAV.startsWith("erc4626:")) {
    if (!CALL_RPC) throw new Error("--nav erc4626 needs an archive eth_call: set ARBITRUM_RPC_URL or --call-rpc");
    const vault = NAV.slice(8);
    const data = `0x07a2d13a${(10n ** 18n).toString(16).padStart(64, "0")}`; // convertToAssets(1e18)
    const out: [number, bigint][] = [];
    for (let b = FROM; b <= TO + NAV_STEP; b += NAV_STEP) {
      const blk = Math.min(b, TO);
      const r = (await rpc(CALL_RPC, "eth_call", [{ to: vault, data }, hex(blk)])) as string;
      if (typeof r !== "string" || r.length < 66) throw new Error(`convertToAssets at block ${blk} returned "${r}": vault not deployed yet, or the endpoint isn't an archive node`);
      out.push([await blockTs(blk), BigInt(r)]);
      if (blk === TO) break;
    }
    return out;
  }
  throw new Error(`unknown --nav ${NAV}`);
}

const int24 = (h: string) => Number(BigInt.asIntN(24, BigInt(h)));
const word = (d: string, i: number) => `0x${d.slice(2 + 64 * i, 2 + 64 * (i + 1))}`;

async function main() {
  const logs = await poolLogs();
  const navs = await navSeries();
  const swaps = logs.filter((l) => l.t[0] === T.swap);
  if (!swaps.length) throw new Error("no swaps in the window");
  // which side the yield token is on: the NAV's token is token0 or token1 of the pool
  let yieldIsCurrency1 = false;
  if (NAV.startsWith("erc4626:") && CALL_RPC) {
    const t1 = (await rpc(CALL_RPC, "eth_call", [{ to: POOL, data: "0xd21220a7" }, "latest"])) as string; // token1()
    yieldIsCurrency1 = `0x${t1.slice(-40)}` === NAV.slice(8).toLowerCase();
  } else if (opt("--yield1")) yieldIsCurrency1 = opt("--yield1") === "true";

  const ev: (ReplayEvent & { logIndex?: number })[] = swaps.map((l) => ({ kind: "swap" as const, block: l.b, ts: l.ts, tick: int24(word(l.d, 4)), logIndex: l.i }));
  const mine = logs
    .filter((l) => l.t[0] !== T.swap && `0x${l.t[1].slice(-40)}` === OWNER)
    .map((l) => ({ l, delta: l.t[0] === T.mint ? BigInt(word(l.d, 1)) : -BigInt(word(l.d, 0)) }))
    .filter((x) => x.delta !== 0n);
  const acts = actionsByTx(mine.map((x) => ({ tx: x.l.tx, owner: OWNER, salt: "active" as const, liquidityDelta: x.delta })));
  for (const x of mine)
    ev.push({ kind: "modify", block: x.l.b, ts: x.l.ts, tx: x.l.tx, logIndex: x.l.i, owner: OWNER, tickLower: int24(x.l.t[2]), tickUpper: int24(x.l.t[3]), liquidityDelta: x.delta, salt: "active", action: acts.get(`${x.l.tx}|${OWNER}`) ?? "REBALANCE" });
  // in chain order first: a NAV read then lands before the first event (swap or the vault's move) at or after its time
  ev.sort((p, q) => p.block - q.block || (p.logIndex ?? 0) - (q.logIndex ?? 0));
  // each NAV read lands before the first event at or after its time
  const all: (ReplayEvent & { logIndex?: number })[] = [...ev];
  for (const [ts, rate] of navs.slice(1)) {
    const after = ev.find((e) => e.ts >= ts);
    if (after) all.push({ kind: "nav", block: after.block, ts, rate, logIndex: -2 });
  }
  all.sort((p, q) => p.block - q.block || (p.logIndex ?? 0) - (q.logIndex ?? 0));
  const first = swaps[0];
  // a constant reference never ages; a read series is as fresh as its last read
  const lastUpdate = NAV === "const" ? Number.MAX_SAFE_INTEGER : navs[0][0] || first.ts;
  const init = { tick: int24(word(first.d, 4)), rate: navs[0][1], lastUpdate, lastTs: first.ts, lastBlock: first.b - 1 };
  const run = replayRun(all as ReplayEvent[], PRICE_RULES_MANDATE, { yieldIsCurrency1, init, checkValue: false, checkStructure: false });

  // one move = one transaction (held back if any checked change in it is); the memory's first hour isn't scored
  const byTx = new Map<string, { block: number; ts: number; reason: string | undefined; tick: number; prevClose: number; ema: number; navTick: number }>();
  for (const v of run.verdicts) {
    if (v.ts < first.ts + 3600) continue;
    const m = byTx.get(v.tx) ?? { block: v.block, ts: v.ts, reason: undefined, tick: v.tick, prevClose: v.prevClose, ema: v.ema, navTick: v.navTick };
    if (v.reason && PRICE.has(v.reason)) m.reason ??= v.reason;
    byTx.set(v.tx, m);
  }
  const rows = [...byTx.entries()].map(([tx, m]) => ({ tx, ...m }));
  const marked = MARK.map((tx) => rows.find((r) => r.tx === tx) ?? { tx, note: "no checked move by this vault in that transaction" });
  const ordinary = rows.filter((r) => !MARK.includes(r.tx) && (!SPLIT || r.ts < SPLIT));
  const heldOrdinary = ordinary.filter((r) => r.reason);
  const reasons = (xs: typeof rows) => xs.reduce<Record<string, number>>((acc, r) => (r.reason ? { ...acc, [r.reason]: (acc[r.reason] ?? 0) + 1 } : acc), {});
  const out = {
    name: NAME,
    pool: POOL,
    vault: OWNER,
    fromBlock: FROM,
    toBlock: TO,
    nav: NAV,
    yieldIsCurrency1,
    swaps: swaps.length,
    vaultMoves: rows.length,
    incident: { moves: marked.length, refused: marked.filter((m) => "reason" in m && m.reason).length, transactions: marked },
    ordinary: { moves: ordinary.length, heldBack: heldOrdinary.length, reasons: reasons(heldOrdinary), held: heldOrdinary },
    note: "price rules only (band 30/10 bps around the reference, 5 bps price memory, 10 bps inside a block); real block timestamps; the memory's first hour not scored",
  };
  const dir = new URL("../data/incidents/", import.meta.url).pathname;
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}${NAME}.json`, JSON.stringify(out, null, 2));
  console.log(`${NAME}: incident ${out.incident.refused}/${out.incident.moves} refused; ordinary moves held back ${out.ordinary.heldBack}/${out.ordinary.moves} ${JSON.stringify(out.ordinary.reasons)} -> data/incidents/${NAME}.json`);
  for (const m of marked) console.log(`  ${m.tx.slice(0, 12)}… ${"note" in m ? m.note : `${m.reason ?? "APPROVED"} tick ${m.tick} memory ${m.ema} close ${m.prevClose} NAV ${m.navTick}`}`);
}

await main();
