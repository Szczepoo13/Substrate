import type { Address } from "viem";
import type { Frame, Mode, Recording } from "@adh/types.ts";
import type { Report, Verdict } from "@adh/report-types.ts";
import { ALLOCATOR_COLORS, DEMO_MANDATE, type MandateView } from "./constants";
import { decodeAll, type DecodedEvent } from "./events";
import { deserializeLog } from "@adh/logsource.ts";
import { weiToNumber } from "./format";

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

/** "$ blocked so far" from recorded holdings: per allocator, (ENFORCE pnl - SHADOW pnl) since frame 0. */
export function blockedAt(m: Model, idx: number): { sUSDe: number; usd: number; per: { label: string; vault: string; usd: number }[] } {
  const frames = m.rec.frames;
  if (!frames.length) return { sUSDe: 0, usd: 0, per: [] };
  const val = (f: Frame, v: string) => {
    const h = f.vaults.find((x) => x.vault.toLowerCase() === v.toLowerCase());
    return h ? BigInt(h.valueAtNav) : 0n;
  };
  const f0 = frames[0];
  const fi = frames[Math.min(idx, frames.length - 1)];
  const nav = weiToNumber(fi.navRate);
  let saved = 0n;
  const per = m.rec.meta.allocators.map((a) => {
    const s = val(fi, a.enforceVault) - val(f0, a.enforceVault) - (val(fi, a.shadowVault) - val(f0, a.shadowVault));
    saved += s;
    return { label: a.label, vault: a.enforceVault, usd: weiToNumber(s) * nav };
  });
  const s = weiToNumber(saved);
  return { sUSDe: s, usd: s * nav, per };
}
