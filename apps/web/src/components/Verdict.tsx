import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { Check, ChevronDown, X } from "lucide-react";
import { REASON_PLAIN } from "@/lib/constants";
import { explain, plainCheck } from "@/lib/explain";
import { cn } from "@/lib/utils";
import { Term } from "./Term";
import { type Model, tagOf, movesUpTo } from "@/lib/view";

const EASE = [0.23, 1, 0.32, 1] as const;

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
      <p className="text-xs text-muted">
        The hook's latest decision <span className="hidden sm:inline">· on the <Term k="protected">protected pool</Term></span>
      </p>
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
            <p className="tabular mt-2 text-sm text-muted">
              {latest.reason ? (
                <>
                  Rule broken: {plainCheck(latest, model.mandate)} <span className="ml-1 font-mono text-[11px] text-bad">{latest.reason}</span>
                </>
              ) : (
                `${checks.length} of ${checks.length} checks passed`
              )}
            </p>
            <p className="mt-2 flex items-center gap-1.5 text-sm text-muted">
              <span className="h-2 w-2 rounded-full" style={{ background: tagOf(model, latest.vault)?.color }} />
              Proposed by {latest.allocatorLabel}
              <span aria-hidden>·</span>
              block {latest.blockNumber}
            </p>
            {twin && !twin.approved && (
              <p className="mt-1 text-sm text-muted">
                The <Term k="twin">twin</Term> executed the same move.
              </p>
            )}

            <button
              onClick={() => setOpen((o) => !o)}
              aria-expanded={open}
              className="mt-4 inline-flex items-center gap-1 text-xs font-medium text-muted transition-colors duration-150 hover:text-fg"
            >
              Show the numbers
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
