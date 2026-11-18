import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { cn } from "@/lib/utils";
import { fmtUsd } from "@/lib/format";
import { blockedAt, type Model } from "@/lib/view";

function useCountUp(target: number, ms = 700) {
  const [v, setV] = useState(target);
  const shown = useRef(target); // the value on screen, so an interrupted count continues from where it is
  useEffect(() => {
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
  }, [target, ms]);
  return v;
}

/** "$ blocked": per rejected manipulation, protected minus twin value change, counted when the replay passes it. */
export function Saved({ model, idx }: { model: Model; idx: number }) {
  const so = blockedAt(model, idx);
  const total = model.report.blocked.incidents.filter((i) => i.kind === "manipulation").length;
  const last = so.done > 0 ? so.passed.at(-1) : undefined;
  const shown = useCountUp(so.usd);

  return (
    <section aria-label="Saved for LPs">
      <p className="text-xs text-muted">Saved for LPs, vs the unprotected twin</p>
      <div className="relative mt-2">
        <AnimatePresence>
          {last && (
            <motion.span
              key={`inc-${so.done}`}
              className="tabular pointer-events-none absolute -top-3 right-0 text-sm font-medium text-ok"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: [0, 1, 1, 0], y: [6, 0, -4, -14] }}
              transition={{ duration: 1.6, times: [0, 0.15, 0.7, 1], ease: [0.23, 1, 0.32, 1] }}
            >
              +{fmtUsd(last.savedUsd)}
            </motion.span>
          )}
        </AnimatePresence>
        <div className={cn("font-display tabular text-5xl font-semibold", so.usd < 0 && "text-bad")}>{fmtUsd(shown)}</div>
      </div>
      <p className="tabular mt-1.5 text-sm text-muted">
        {so.done} of {total} {total === 1 ? "attack" : "attacks"} stopped
      </p>
    </section>
  );
}
