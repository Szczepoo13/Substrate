import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { fmtUsd } from "@/lib/format";
import { blockedAt, type Model } from "@/lib/view";
import { useJson } from "./Studies";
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

interface SweepFile {
  vaultUsd: string;
  scenes: { push: number; width: number; attackerTwinUsd: string }[];
}
const usd = (wei: string) => Number(BigInt(wei)) / 1e18;
const GAMMA_PUSH = 1100; // bps, the size of Gamma's pushes
const SCALE = 50; // the sweep's largest vault, as on the evidence page

/**
 * The attacks in the replay, counted once the price has settled back: how many the hook stopped, and what the twin
 * lost to them (per rejected manipulation, protected minus twin value change). The amount is small because the
 * demo's pushes are, so the panel says so and gives the measured amount for a Gamma-sized push next to it.
 */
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
    .filter((x) => x > 0);
  const perVault = held.length ? held.reduce((x, y) => x + y, 0) / held.length : 0;
  const push = Math.max(0, ...model.rec.frames.map((f) => Math.abs(f.enforce.tick - f.enforce.navTick)));
  const sweep = useJson<SweepFile>("sweep.json").data;
  const gamma = sweep?.scenes.find((s) => s.push === GAMMA_PUSH && s.width === 12);
  const all = total > 0 && so.done === total;

  return (
    <section aria-label="Attacks stopped">
      <p className="text-sm text-muted">Attacks stopped</p>
      <div className={cn("font-display tabular mt-1 text-5xl font-semibold", all && "text-ok")}>
        {so.done} of {total}
      </div>
      <p className="mt-2 text-sm leading-relaxed">
        {so.done === 0 ? (
          "Each attack is counted once the price has settled back."
        ) : (
          <>
            The <Term k="twin">twin</Term> let {so.done === 1 ? "it" : "them"} through and ended{" "}
            <span className={cn("tabular font-semibold", so.usd > 0 && "text-bad")}>{fmtUsd(Math.abs(shown))}</span> {so.usd >= 0 ? "behind" : "ahead"}.
          </>
        )}
      </p>
      {perVault >= 1000 && (
        <p className="mt-3 text-sm leading-relaxed text-muted">
          The amount is small because these pushes are small: {push} bps, on vaults of about ${(perVault / 1e6).toFixed(1)}M.
          {gamma && sweep && (
            <>
              {" "}
              A push of 11%, the size of Gamma's, takes <span className="tabular font-semibold text-fg">{fmtUsd(usd(gamma.attackerTwinUsd) * SCALE, 0)}</span> from a $
              {((usd(sweep.vaultUsd) * SCALE) / 1e6).toFixed(0)}M vault in one attack. The hook refuses that too.{" "}
              <a href="?view=evidence#sweep" className="group inline-flex items-center gap-1 font-medium text-fg">
                See it measured <ArrowRight size={13} className="transition-transform duration-150 group-hover:translate-x-0.5" />
              </a>
            </>
          )}
        </p>
      )}
      {Math.abs(policy) >= 0.005 && ( // below a cent it would print "$0.00"
        <p className="tabular mt-3 text-sm leading-relaxed text-muted">
          {policy < 0
            ? `The other rules (width, ratio, cooldown) cost ${fmtUsd(-policy)} in this run. That is the fees the twin earned on moves the mandate refused.`
            : `The other rules (width, ratio, cooldown) left the protected vaults ${fmtUsd(policy)} ahead in this run.`}
        </p>
      )}
    </section>
  );
}
