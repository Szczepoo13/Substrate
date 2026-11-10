import { useEffect, useRef, useState } from "react";
import { Card, CardContent, CardHeader } from "./ui/card";
import { fmtNum, fmtUsd, weiToNumber } from "@/lib/format";
import { blockedAt, type Model } from "@/lib/view";

function useCountUp(target: number, ms = 700) {
  const [v, setV] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / ms);
      const e = 1 - Math.pow(1 - k, 3);
      setV(a + (target - a) * e);
      if (k < 1) raf = requestAnimationFrame(tick);
      else from.current = target;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

export function BlockedCounter({ model, idx }: { model: Model; idx: number }) {
  const last = idx >= model.rec.frames.length - 1;
  // at the end of the run show the report's number (same as the CLI); during replay, the same formula per frame
  const so = blockedAt(model, idx);
  const usd = last ? model.report.blocked.totalUsd : so.usd;
  const sUSDe = last ? weiToNumber(model.report.blocked.totalToken1Wei) : so.sUSDe;
  const shown = useCountUp(usd);

  return (
    <Card>
      <CardHeader title="$ blocked" hint="ENFORCE − SHADOW realised value, same flow, same start" />
      <CardContent>
        <div className={`tabular text-4xl font-black tracking-tight sm:text-5xl ${usd > 0 ? "text-ok" : usd < 0 ? "text-bad" : ""}`}>
          {fmtUsd(shown)}
        </div>
        <p className="tabular mt-1 text-xs text-muted">{fmtNum(sUSDe)} sUSDe at NAV</p>
        <ul className="mt-3 space-y-1">
          {model.report.blocked.perAllocator.map((p) => {
            const tag = model.vaults.get(p.enforceVault.toLowerCase());
            return (
              <li key={p.enforceVault} className="flex items-center justify-between text-sm">
                <span className="flex items-center gap-2">
                  <span className="inline-block h-2 w-2 rounded-full" style={{ background: tag?.color }} />
                  {p.label}
                </span>
                <span className="tabular font-mono text-xs">{last ? fmtUsd(p.savedUsd) : "…"}</span>
              </li>
            );
          })}
        </ul>
        {!last && <p className="mt-2 text-[11px] text-muted">Per-allocator split appears at the end of the run.</p>}
      </CardContent>
    </Card>
  );
}
