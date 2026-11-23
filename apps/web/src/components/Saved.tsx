import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";
import { fmtUsd, fmtUsdSignedNum } from "@/lib/format";
import { blockedAt, type Model } from "@/lib/view";
import { Term } from "./Term";

function useCountUp(target: number, ms = 700) {
  const [v, setV] = useState(target);
  const shown = useRef(target); // the value on screen, so an interrupted count continues from where it is
  const reduce = useReducedMotion();
  useEffect(() => {
    if (reduce) {
      shown.current = target;
      setV(target);
      return;
    }
    const start = performance.now();
    const a = shown.current;
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / ms);
      shown.current = a + (target - a) * (1 - Math.pow(1 - k, 3));
      setV(shown.current);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms, reduce]);
  return v;
}

/** "$ blocked": per rejected manipulation, protected minus twin value change, counted when the replay passes it. */
export function Saved({ model, idx }: { model: Model; idx: number }) {
  const so = blockedAt(model, idx);
  const total = model.report.blocked.incidents.filter((i) => i.kind === "manipulation").length;
  const policy = model.report.blocked.policyCostUsd;
  const shown = useCountUp(so.usd);
  // the scale behind the amount: what a protected vault holds at this step (USD at NAV, 18 decimals)
  const vaults = model.rec.frames[idx]?.vaults ?? [];
  const held = model.rec.meta.allocators
    .map((a) => vaults.find((v) => v.vault.toLowerCase() === a.enforceVault.toLowerCase()))
    .map((v) => (v ? Number(v.valueAtNav) / 1e18 : 0))
    .filter((usd) => usd > 0);
  const perVault = held.length ? held.reduce((x, y) => x + y, 0) / held.length : 0;

  // the amount that just settled floats off the total, only when the replay moves forward past an incident
  const prev = useRef({ done: so.done, usd: so.usd });
  const [pop, setPop] = useState<{ key: number; delta: number } | null>(null);
  useEffect(() => {
    if (so.done > prev.current.done) setPop({ key: so.done, delta: so.usd - prev.current.usd });
    else if (so.done < prev.current.done) setPop(null);
    prev.current = { done: so.done, usd: so.usd };
  }, [so.done, so.usd]);

  return (
    <section aria-label="Saved for LPs">
      <p className="text-xs text-muted">
        Saved for the vaults, vs the <Term k="twin">twin</Term>
      </p>
      <div className="relative mt-2">
        <AnimatePresence initial={false}>
          {pop && (
            <motion.span
              key={`inc-${pop.key}`}
              className={cn("tabular pointer-events-none absolute -top-3 right-0 text-sm font-medium", pop.delta < 0 ? "text-bad" : "text-ok")}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: [0, 1, 1, 0], y: [6, 0, -4, -14] }}
              exit={{ opacity: 0 }}
              transition={{ duration: 1.6, times: [0, 0.15, 0.7, 1], ease: [0.23, 1, 0.32, 1] }}
            >
              {fmtUsdSignedNum(pop.delta)}
            </motion.span>
          )}
        </AnimatePresence>
        <div className={cn("font-display tabular text-5xl font-semibold", so.usd < 0 && "text-bad")}>{fmtUsd(shown)}</div>
      </div>
      <p className="tabular mt-1.5 text-sm text-muted">
        {so.done} of {total} {total === 1 ? "attack" : "attacks"} counted so far
      </p>
      <p className="mt-1 text-xs leading-relaxed text-muted">An attack is counted once the price has settled back and both pools can be compared.</p>
      {perVault >= 1000 && (
        <p className="mt-1 text-xs leading-relaxed text-muted">
          Small on purpose: demo vaults of about ${(perVault / 1e6).toFixed(1)}M each and small pushes. The loss grows with the vault and the push;
          Gamma's pushes were 11–12%.
        </p>
      )}
      {Math.abs(policy) >= 0.005 && ( // below a cent it would print "$0.00"
        <p className="tabular mt-3 text-xs leading-relaxed text-muted">
          {policy < 0
            ? `Rule rejections (width, ratio, cooldown) cost ${fmtUsd(-policy)} over the run: fees the twin earned on moves the mandate refused.`
            : `Rule rejections (width, ratio, cooldown) added ${fmtUsd(policy)} over the run vs the twin.`}
        </p>
      )}
    </section>
  );
}
