import type { Verdict } from "@adh/report-types.ts";
import { Card, CardContent, CardHeader } from "./ui/card";
import { Badge } from "./ui/badge";
import { REASON_TEXT, type MandateView } from "@/lib/constants";
import { cn } from "@/lib/utils";
import { type Model, tagOf, movesUpTo } from "@/lib/view";

/** Spells out the comparison the hook made, with the values it used. */
export function explain(v: Verdict, m: MandateView): { line: string; ok: boolean }[] {
  const d = (a: number, b: number) => Math.abs(a - b);
  // The hook's verdict is authoritative: it compares against the fractional Q32.32 EMA (shown here floored), so a
  // recomputation from integer ticks can't overrule it. Approved => every check passed; the failing reason => failed.
  const pass = (reason: string, computed: boolean) => (v.approved ? true : v.reason === reason ? false : computed);
  const sign = (ok: boolean) => (ok ? "≤" : ">");
  const execOk = pass("EXEC_DEVIATION", d(v.prevClose, v.ema) <= m.maxExecDeviationBps);
  const exec = { line: `|prevClose − EMA| ≈ |${v.prevClose} − ${v.ema}| ≈ ${d(v.prevClose, v.ema)} bps ${sign(execOk)} ${m.maxExecDeviationBps} bps (EMA is fractional on chain)`, ok: execOk };
  const intraOk = pass("INTRA_BLOCK", d(v.tick, v.prevClose) <= m.maxIntraBlockBps);
  const intra = { line: `|tick − prevClose| = |${v.tick} − ${v.prevClose}| = ${d(v.tick, v.prevClose)} bps ${sign(intraOk)} ${m.maxIntraBlockBps} bps`, ok: intraOk };
  const inBand = v.bandLo !== undefined && v.bandHi !== undefined && v.tick >= v.bandLo && v.tick < v.bandHi;
  const bandOk = pass("OUT_OF_BAND", inBand);
  const band = v.bandLo !== undefined && v.bandHi !== undefined
    ? { line: `tick ${v.tick} ${bandOk ? "∈" : "∉"} band [${v.bandLo}, ${v.bandHi})`, ok: bandOk }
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
      return [{ line: v.range ? `width ${v.range.tickUpper - v.range.tickLower} ∉ [${m.minActiveWidth}, ${m.maxActiveWidth}] ticks` : `width must be within [${m.minActiveWidth}, ${m.maxActiveWidth}] ticks`, ok: false }];
    case "COOLDOWN":
      return [{ line: `active range changed less than ${m.activeCooldownSec / 3600} h ago`, ok: false }];
    case "RATIO":
      return [{ line: `active value × ${m.maxActiveRatio} > base value`, ok: false }];
    case "ORACLE_STALE":
      return [{ line: `NAV older than ${m.maxOracleAgeSec / 3600} h`, ok: false }];
    case undefined:
      return [exec, intra, ...(band ? [band] : []), cover];
    default:
      return [{ line: REASON_TEXT[v.reason], ok: false }];
  }
}

export function VerdictCard({ model, idx }: { model: Model; idx: number }) {
  const all = movesUpTo(model, idx);
  const latest = [...all].reverse().find((v) => v.mode === "ENFORCE");
  const twin = latest && [...all].reverse().find((v) => v.mode === "SHADOW" && v.blockNumber === latest.blockNumber && v.allocatorLabel === latest.allocatorLabel);

  return (
    <Card aria-live="polite">
      <CardHeader title="Verdict" hint="the last allocator move on the ENFORCE pool" />
      <CardContent>
        {!latest ? (
          <p className="text-sm text-muted">No allocator moves yet.</p>
        ) : (
          <>
            <div className="flex items-center justify-between gap-3">
              <div
                className={cn(
                  "rounded-lg px-3 py-1.5 text-2xl font-black tracking-tight sm:text-3xl",
                  latest.approved ? "bg-ok-bg text-ok" : "bg-bad-bg text-bad",
                )}
              >
                {latest.approved ? "APPROVED" : "REJECTED"}
              </div>
              <div className="text-right text-xs text-muted">
                <div className="font-medium text-fg">
                  <span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: tagOf(model, latest.vault)?.color }} />
                  {latest.allocatorLabel}
                </div>
                block {latest.blockNumber}
              </div>
            </div>
            {latest.reason && (
              <p className="mt-3 text-sm">
                <span className="font-mono font-semibold text-bad">{latest.reason}</span>
                <span className="text-muted">: {REASON_TEXT[latest.reason]}</span>
              </p>
            )}
            <ul className="mt-3 space-y-1.5">
              {explain(latest, model.mandate).map((x, i) => (
                <li key={i} className="flex items-start gap-2 font-mono text-[13px]">
                  <span className={cn("mt-0.5 shrink-0 font-bold", x.ok ? "text-ok" : "text-bad")}>{x.ok ? "✓" : "✗"}</span>
                  <span className="tabular">{x.line}</span>
                </li>
              ))}
            </ul>
            <dl className="tabular mt-3 grid grid-cols-4 gap-2 font-mono text-xs">
              {(
                [
                  ["tick", latest.tick],
                  ["prev", latest.prevClose],
                  ["EMA", latest.ema],
                  ["NAV", latest.navTick],
                ] as const
              ).map(([k, v]) => (
                <div key={k} className="rounded-md bg-card-2 px-2 py-1">
                  <dt className="text-[10px] uppercase text-muted">{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            {twin && (
              <p className="mt-3 flex items-center gap-2 text-xs text-muted">
                <Badge tone={twin.approved ? "ok" : "warn"}>SHADOW twin</Badge>
                {twin.approved ? "approved there too" : `same move executed anyway (would reject: ${twin.reason})`}
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
