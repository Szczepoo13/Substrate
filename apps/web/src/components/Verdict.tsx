import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { Check, ChevronDown, X } from "lucide-react";
import type { Verdict as V } from "@adh/report-types.ts";
import { REASON_PLAIN, REASON_TEXT, type MandateView } from "@/lib/constants";
import { cn } from "@/lib/utils";
import { type Model, tagOf, movesUpTo } from "@/lib/view";

const EASE = [0.23, 1, 0.32, 1] as const;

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

/** The last allocator move on the protected pool: one word, one sentence, the maths behind a disclosure. */
export function Verdict({ model, idx }: { model: Model; idx: number }) {
  const [open, setOpen] = useState(false);
  const all = movesUpTo(model, idx);
  const latest = [...all].reverse().find((v) => v.mode === "ENFORCE");
  const twin = latest && [...all].reverse().find((v) => v.mode === "SHADOW" && v.blockNumber === latest.blockNumber && v.allocatorLabel === latest.allocatorLabel);
  const key = latest ? `${latest.txHash}:${latest.vault}` : "none";
  const rejected = !!latest && !latest.approved;
  const checks = latest ? explain(latest, model.mandate) : [];

  return (
    <section aria-live="polite" aria-label="Last verdict">
      <p className="text-xs text-muted">Last move on the protected pool</p>
      {!latest ? (
        <p className="font-display mt-2 text-3xl font-semibold text-muted">Waiting</p>
      ) : (
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={key}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, transition: { duration: 0.12 } }}
            transition={{ duration: 0.22, ease: EASE }}
          >
            {/* REJECTED lands with a little weight, APPROVED just settles */}
            <motion.div
              className={cn("font-display mt-2 flex items-center gap-2.5 text-4xl font-semibold", latest.approved ? "text-ok" : "text-bad")}
              initial={rejected ? { opacity: 0, scale: 1.08, filter: "blur(6px)" } : { opacity: 0, filter: "blur(3px)" }}
              animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
              transition={{ type: "spring", duration: 0.45, bounce: rejected ? 0.25 : 0 }}
              style={{ transformOrigin: "left center" }}
            >
              <span className={cn("grid h-8 w-8 place-items-center rounded-full", latest.approved ? "bg-ok-bg" : "bg-bad-bg")}>
                {latest.approved ? <Check size={18} strokeWidth={2.5} /> : <X size={18} strokeWidth={2.5} />}
              </span>
              {latest.approved ? "Approved" : "Rejected"}
            </motion.div>

            <p className="mt-3 text-[15px] leading-relaxed">{latest.reason ? REASON_PLAIN[latest.reason] : REASON_PLAIN.APPROVED}</p>
            <p className="tabular mt-2 font-mono text-xs text-muted">
              {latest.reason ? (
                <>
                  <span className="text-bad">{latest.reason}</span> · {checks.find((c) => !c.ok)?.line ?? REASON_TEXT[latest.reason]}
                </>
              ) : (
                `${checks.length} of ${checks.length} checks passed`
              )}
            </p>
            <p className="mt-2 flex items-center gap-1.5 text-sm text-muted">
              <span className="h-2 w-2 rounded-full" style={{ background: tagOf(model, latest.vault)?.color }} />
              {latest.allocatorLabel}
              <span aria-hidden>·</span>
              block {latest.blockNumber}
            </p>
            {twin && !twin.approved && <p className="mt-1 text-sm text-muted">The unprotected twin executed the same move.</p>}

            <button
              onClick={() => setOpen((o) => !o)}
              aria-expanded={open}
              className="mt-4 inline-flex items-center gap-1 text-xs font-medium text-muted transition-colors duration-150 hover:text-fg"
            >
              All values
              <ChevronDown size={14} className={cn("transition-transform duration-200 ease-[var(--ease-out)]", open && "rotate-180")} />
            </button>
            <AnimatePresence initial={false}>
              {open && (
                <motion.ul
                  className="overflow-hidden"
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.2, ease: EASE }}
                >
                  <li className="tabular mt-2.5 font-mono text-xs text-muted">
                    tick {latest.tick} · prev close {latest.prevClose} · EMA {latest.ema} · NAV {latest.navTick}
                  </li>
                  {checks.map((x, i) => (
                    <li key={i} className="mt-1.5 flex items-start gap-2 font-mono text-xs">
                      {x.ok ? <Check size={13} className="mt-0.5 shrink-0 text-ok" /> : <X size={13} className="mt-0.5 shrink-0 text-bad" />}
                      <span className="tabular text-muted">{x.line}</span>
                    </li>
                  ))}
                </motion.ul>
              )}
            </AnimatePresence>
          </motion.div>
        </AnimatePresence>
      )}
    </section>
  );
}
