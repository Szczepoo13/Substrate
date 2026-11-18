import type { Address } from "viem";
import type { Mode, Recording } from "@adh/types.ts";
import type { Report, Verdict } from "@adh/report-types.ts";
import { ALLOCATOR_COLORS, DEMO_MANDATE, type MandateView } from "./constants";
import { decodeAll, type DecodedEvent } from "./events";
import { deserializeLog } from "@adh/logsource.ts";

export interface VaultTag {
  label: string;
  mode: Mode;
  color: string;
  allocator: Address;
}

export interface Model {
  rec: Recording;
  report: Report;
  events: DecodedEvent[];
  vaults: Map<string, VaultTag>;
  mandate: MandateView;
  /** sUSDe is currency1 => a discount (sUSDe cheaper) is a HIGHER tick */
  yieldIsCurrency1: boolean;
  frameIndexOfBlock: (block: bigint | string) => number;
}

export function buildModel(rec: Recording, report: Report): Model {
  const vaults = new Map<string, VaultTag>();
  rec.meta.allocators.forEach((a, i) => {
    const color = ALLOCATOR_COLORS[i % ALLOCATOR_COLORS.length];
    vaults.set(a.enforceVault.toLowerCase(), { label: a.label, mode: "ENFORCE", color, allocator: a.address });
    vaults.set(a.shadowVault.toLowerCase(), { label: a.label, mode: "SHADOW", color, allocator: a.address });
  });
  const blocks = rec.frames.map((f) => BigInt(f.blockNumber));
  const frameIndexOfBlock = (b: bigint | string) => {
    const x = BigInt(b);
    let lo = 0;
    for (let i = 0; i < blocks.length; i++) if (blocks[i] <= x) lo = i;
    // events in a block land on the first frame recorded at or after it
    const at = blocks.findIndex((v) => v >= x);
    return at === -1 ? lo : at;
  };
  const mandate = ((rec.meta as unknown as { mandate?: Partial<MandateView> }).mandate ?? {}) as Partial<MandateView>;
  return {
    rec,
    report,
    events: decodeAll(rec.logs.map(deserializeLog)),
    vaults,
    mandate: { ...DEMO_MANDATE, ...mandate },
    yieldIsCurrency1: rec.meta.usde.toLowerCase() < rec.meta.susde.toLowerCase(),
    frameIndexOfBlock,
  };
}

export const tagOf = (m: Model, vault: string): VaultTag | undefined => m.vaults.get(vault.toLowerCase());

/** Allocator moves only: a refused rebaseBase (e.g. a public / Reactive trigger) is not the allocator's move. */
export function isAllocatorMove(v: Verdict): boolean {
  return v.action !== "REBASE";
}

export function movesUpTo(m: Model, idx: number): Verdict[] {
  return verdictsUpTo(m, idx).filter(isAllocatorMove);
}

export function verdictsUpTo(m: Model, idx: number): Verdict[] {
  const f = m.rec.frames[idx];
  if (!f) return [];
  const b = BigInt(f.blockNumber);
  return m.report.verdicts.filter((v) => BigInt(v.blockNumber) <= b);
}

export function eventsUpTo(m: Model, idx: number, name?: string): DecodedEvent[] {
  const f = m.rec.frames[idx];
  if (!f) return [];
  const b = BigInt(f.blockNumber);
  return m.events.filter((e) => e.blockNumber <= b && (!name || e.name === name));
}

/** "$ blocked" as replay passes each incident's end block (manipulation incidents only, same numbers as the CLI). */
export function blockedAt(m: Model, idx: number): { usd: number; done: number } {
  const frames = m.rec.frames;
  if (!frames.length) return { usd: 0, done: 0 };
  const at = BigInt(frames[Math.min(idx, frames.length - 1)].blockNumber);
  const passed = m.report.blocked.incidents.filter((i) => i.kind === "manipulation" && BigInt(i.endBlock) <= at);
  return { usd: passed.reduce((x, i) => x + i.savedUsd, 0), done: passed.length };
}

/** Link to a page state, keeping the current query (rec=, live=, theme=) and changing only what's given. */
export function hrefWith(changes: Record<string, string | null>): string {
  const p = new URLSearchParams(window.location.search);
  for (const [k, v] of Object.entries(changes)) {
    if (v === null) p.delete(k);
    else p.set(k, v);
  }
  const q = p.toString();
  return q ? `?${q}` : window.location.pathname;
}

/** A verdict moment on the timeline. */
export interface Marker {
  idx: number;
  kind: "rejected" | "approved";
  twinExecuted: boolean;
}

/** The allocator verdicts on the protected pool, one marker per frame (a rejection wins over an approval), with
 *  whether the twin executed the same allocator's move in that block. */
export function markersOf(model: Model): Marker[] {
  const at = new Map<number, Marker>();
  for (const v of model.report.verdicts) {
    if (v.mode !== "ENFORCE" || v.action === "REBASE") continue;
    const idx = model.frameIndexOfBlock(v.blockNumber);
    if (at.get(idx)?.kind === "rejected") continue;
    const twinExecuted = model.report.verdicts.some(
      (s) => s.mode === "SHADOW" && s.action !== "REBASE" && s.blockNumber === v.blockNumber && s.allocatorLabel === v.allocatorLabel,
    );
    at.set(idx, { idx, kind: v.approved ? "approved" : "rejected", twinExecuted });
  }
  return [...at.values()].sort((a, b) => a.idx - b.idx);
}
