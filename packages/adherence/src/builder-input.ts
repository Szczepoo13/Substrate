/**
 * The mandate builder's data: the exact event streams the Mandate Replay runs (src/lp-replay.ts, src/incident-replay.ts),
 * saved compactly so the dashboard can rerun them with a mandate the visitor writes. Same engine (replayRun), same
 * events, same order, same scoring (one transaction = one move, held back when any change in it fails a price rule;
 * the price memory's first hour not scored), so at the published mandate it reproduces the published counts (test).
 */
import { replayRun, type Action, type ReplayEvent, type ReplayMandate } from "./mandate-replay.ts";

const ACTIONS: Action[] = ["REBALANCE", "REBASE", "OWNER_EXIT"];
const PRICE_RULES = new Set(["ORACLE_STALE", "OUT_OF_BAND", "EXEC_DEVIATION", "INTRA_BLOCK"]);

/** swap [block, ts, tick, logIndex] · nav [block, ts, rate, logIndex | null] · modify [block, ts, tx, logIndex, owner, lo, hi, delta, action] */
type Row = [number, number, number, number] | [number, number, string, number | null] | [number, number, number, number, number, number, number, string, number];

export interface BuilderInput {
  name: string;
  /** shown to the visitor: what this history is */
  label: string;
  yieldIsCurrency1: boolean;
  init: { tick: number; rate: string; lastUpdate: number; lastTs: number; lastBlock: number };
  /** moves before this time aren't scored: the price memory's first hour */
  scoreFrom: number;
  /** moves after this time aren't counted as ordinary work (the incident's start), 0 = none */
  split: number;
  owners: string[];
  txs: string[];
  /** the incident's transactions, all of them, as the published replay counts them (one with no scored move is
   *  counted, not refused) */
  markTxs: string[];
  rows: Row[];
}

type Ev = ReplayEvent & { logIndex?: number };

export function encodeBuilderInput(
  meta: Omit<BuilderInput, "owners" | "txs" | "markTxs" | "rows" | "init"> & { init: { tick: number; rate: bigint; lastUpdate: number; lastTs: number; lastBlock: number } },
  events: Ev[],
  marks: string[] = [],
): BuilderInput {
  const owners: string[] = [];
  const txs: string[] = [];
  const idx = (xs: string[], x: string) => {
    let i = xs.indexOf(x);
    if (i < 0) i = xs.push(x) - 1;
    return i;
  };
  const rows: Row[] = events.map((e) => {
    if (e.kind === "swap") return [e.block, e.ts, e.tick, e.logIndex ?? 0];
    if (e.kind === "nav") return [e.block, e.ts, e.rate.toString(), e.logIndex ?? null];
    if (e.kind === "modify")
      return [e.block, e.ts, idx(txs, e.tx), e.logIndex, idx(owners, e.owner), e.tickLower, e.tickUpper, e.liquidityDelta.toString(), ACTIONS.indexOf(e.action)];
    throw new Error(`a ${e.kind} event has no place in builder input`);
  });
  return { ...meta, init: { ...meta.init, rate: meta.init.rate.toString() }, owners, txs, markTxs: marks.map((t) => t.toLowerCase()), rows };
}

/** The events of one LP (every swap and NAV read, and only that LP's moves), in the order they were saved. */
export function eventsFor(input: BuilderInput, owner: number): ReplayEvent[] {
  const out: ReplayEvent[] = [];
  for (const r of input.rows) {
    if (r.length === 4 && typeof r[2] === "number") out.push({ kind: "swap", block: r[0], ts: r[1], tick: r[2] });
    else if (r.length === 4) out.push({ kind: "nav", block: r[0], ts: r[1], rate: BigInt(r[2] as string) });
    else {
      const m = r as [number, number, number, number, number, number, number, string, number];
      if (m[4] !== owner) continue;
      out.push({ kind: "modify", block: m[0], ts: m[1], tx: input.txs[m[2]], logIndex: m[3], owner: input.owners[m[4]], tickLower: m[5], tickUpper: m[6], liquidityDelta: BigInt(m[7]), salt: "active", action: ACTIONS[m[8]] });
    }
  }
  return out;
}

export interface BuilderScore {
  /** ordinary moves (before the incident, if any) and how many the price rules would have held back */
  moves: number;
  held: number;
  byReason: Record<string, number>;
  /** the incident's transactions and how many the price rules refuse */
  marks: number;
  refused: number;
}

/** Every LP's moves through the price rules of `m`, scored as the published replays score them. */
export function scoreMandate(input: BuilderInput, m: ReplayMandate): BuilderScore {
  const init = { ...input.init, rate: BigInt(input.init.rate) };
  const marked = new Set(input.markTxs);
  const refused = new Set<string>();
  const s: BuilderScore = { moves: 0, held: 0, byReason: {}, marks: marked.size, refused: 0 };
  for (let o = 0; o < input.owners.length; o++) {
    const run = replayRun(eventsFor(input, o), m, { yieldIsCurrency1: input.yieldIsCurrency1, init, checkValue: false, checkStructure: false });
    const byTx = new Map<string, { ts: number; reason?: string }>();
    for (const v of run.verdicts) {
      if (v.ts < input.scoreFrom) continue;
      const x = byTx.get(v.tx) ?? { ts: v.ts };
      if (v.reason && PRICE_RULES.has(v.reason)) x.reason ??= v.reason;
      byTx.set(v.tx, x);
    }
    for (const [tx, x] of byTx) {
      if (marked.has(tx)) {
        if (x.reason) refused.add(tx);
      } else if (!input.split || x.ts < input.split) {
        s.moves++;
        if (x.reason) {
          s.held++;
          s.byReason[x.reason] = (s.byReason[x.reason] ?? 0) + 1;
        }
      }
    }
  }
  s.refused = refused.size;
  return s;
}
