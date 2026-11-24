import type { Verdict as V } from "@adh/report-types.ts";
import { REASON_TEXT, type MandateView } from "./constants";

/** Spells out the comparison the hook made, with the values it used. */
export function explain(v: V, m: MandateView): { line: string; ok: boolean }[] {
  const d = (a: number, b: number) => Math.abs(a - b);
  // The hook's verdict is authoritative: it compares against the fractional Q32.32 EMA (shown here floored), so a
  // recomputation from integer ticks can't overrule it. Approved => every check passed; the failing reason => failed.
  const pass = (reason: string, computed: boolean) => (v.approved ? true : v.reason === reason ? false : computed);
  const sign = (ok: boolean) => (ok ? "≤" : ">");
  const execOk = pass("EXEC_DEVIATION", d(v.prevClose, v.ema) <= m.maxExecDeviationBps);
  const exec = { line: `|prevClose − EMA| ≈ |${v.prevClose} − ${v.ema}| ≈ ${d(v.prevClose, v.ema)} bps ${sign(execOk)} ${m.maxExecDeviationBps}`, ok: execOk };
  const intraOk = pass("INTRA_BLOCK", d(v.tick, v.prevClose) <= m.maxIntraBlockBps);
  const intra = { line: `|tick − prevClose| = |${v.tick} − ${v.prevClose}| = ${d(v.tick, v.prevClose)} bps ${sign(intraOk)} ${m.maxIntraBlockBps}`, ok: intraOk };
  const inBand = v.bandLo !== undefined && v.bandHi !== undefined && v.tick >= v.bandLo && v.tick < v.bandHi;
  const bandOk = pass("OUT_OF_BAND", inBand);
  const band = v.bandLo !== undefined && v.bandHi !== undefined
    ? { line: `tick ${v.tick} ${bandOk ? "∈" : "∉"} [${v.bandLo}, ${v.bandHi})`, ok: bandOk }
    : undefined;
  // same bounds as the hook: floor(EMA) on the low side, ceil(EMA) (<= floor + 1) on the high side
  const lo = Math.min(v.tick, v.ema, v.navTick) - m.activeMarginTicks;
  const hi = Math.max(v.tick, v.ema + 1, v.navTick) + m.activeMarginTicks;
  const covers = !!v.range && v.range.tickLower <= lo && v.range.tickUpper > hi;
  const coverOk = pass("NOT_CONTAINED", v.range ? covers : v.reason !== "NOT_CONTAINED");
  const cover = v.range
    ? { line: `range [${v.range.tickLower}, ${v.range.tickUpper}) ${coverOk ? "covers" : "misses"} [${lo}, ${hi}] (tick, EMA, NAV ± ${m.activeMarginTicks})`, ok: coverOk }
    : { line: `range must cover [${lo}, ${hi}] (tick, EMA, NAV ± ${m.activeMarginTicks})`, ok: coverOk };

  switch (v.reason) {
    case "EXEC_DEVIATION":
      return [exec];
    case "INTRA_BLOCK":
      return [intra];
    case "OUT_OF_BAND":
      return band ? [band] : [{ line: "tick outside the NAV band", ok: false }];
    case "NOT_CONTAINED":
      return [cover];
    case "WIDTH":
      return [{ line: v.range ? `width ${v.range.tickUpper - v.range.tickLower} ∉ [${m.minActiveWidth}, ${m.maxActiveWidth}]` : `width must be within [${m.minActiveWidth}, ${m.maxActiveWidth}]`, ok: false }];
    case "COOLDOWN":
      return [{ line: `last change < ${m.activeCooldownSec / 3600} h ago`, ok: false }];
    case "RATIO":
      return [{ line: `active × ${m.maxActiveRatio} > base`, ok: false }];
    case "ORACLE_STALE":
      return [{ line: `NAV older than ${m.maxOracleAgeSec / 3600} h`, ok: false }];
    case undefined:
      return [exec, intra, ...(band ? [band] : []), cover];
    default:
      return [{ line: REASON_TEXT[v.reason], ok: false }];
  }
}

/** The deciding comparison in words, for the visible verdict line (the formula stays under "All values"). */
export function plainCheck(v: V, m: MandateView): string {
  const d = (a: number, b: number) => Math.abs(a - b);
  switch (v.reason) {
    case "EXEC_DEVIATION": {
      // the hook compares against the fractional EMA; the reported one is floored, so a refusal can show as = limit
      const gap = d(v.prevClose, v.ema);
      const apart = gap > m.maxExecDeviationBps ? `${gap} bps` : `more than ${m.maxExecDeviationBps} bps`;
      return `price vs its recent memory: ${apart} apart (limit ${m.maxExecDeviationBps})`;
    }
    case "INTRA_BLOCK":
      return `the price moved ${d(v.tick, v.prevClose)} bps inside this block (limit ${m.maxIntraBlockBps})`;
    case "OUT_OF_BAND":
      return `the price is ${d(v.tick, v.navTick)} bps from NAV, outside the curator's band`;
    case "NOT_CONTAINED":
      return "the range leaves the price, its memory or NAV uncovered";
    case "WIDTH":
      return v.range
        ? `a ${v.range.tickUpper - v.range.tickLower} bps range (allowed ${m.minActiveWidth} to ${m.maxActiveWidth})`
        : `range width outside ${m.minActiveWidth} to ${m.maxActiveWidth} bps`;
    case "RATIO":
      return `the active range is bigger than 1/${m.maxActiveRatio} of the base`;
    case "COOLDOWN":
      return `the range changed less than ${m.activeCooldownSec / 3600} h ago`;
    case undefined:
      return "every check passed";
    default:
      return REASON_TEXT[v.reason];
  }
}
