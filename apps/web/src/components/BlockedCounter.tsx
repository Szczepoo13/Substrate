import { useEffect, useRef, useState } from "react";
import { Card, CardContent, CardHeader } from "./ui/card";
import { fmtUsd } from "@/lib/format";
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
  // incidents from the report (same numbers as the CLI), added as the replay passes each one's end block
  const so = blockedAt(model, idx);
  const usd = so.usd;
  const total = model.report.blocked.incidents.filter((i) => i.kind === "manipulation").length;
  const shown = useCountUp(usd);

  return (
    <Card>
      <CardHeader title="$ blocked" hint="per rejected manipulation: ENFORCE − SHADOW value change, calm price to calm price" />
      <CardContent>
        <div className={`tabular text-4xl font-black tracking-tight sm:text-5xl ${usd > 0 ? "text-ok" : usd < 0 ? "text-bad" : ""}`}>
          {fmtUsd(shown)}
        </div>
        <p className="tabular mt-1 text-xs text-muted">
          {so.done}/{total} attacks settled · policy rules cost {fmtUsd(model.report.blocked.policyCostUsd)}
        </p>
        <ul className="mt-3 space-y-1">
          {model.report.blocked.perAllocator.map((p) => {
            const tag = model.vaults.get(p.enforceVault.toLowerCase());
            return (
              <li key={p.enforceVault} className="flex items-center justify-between text-sm">
                <span className="flex items-center gap-2">
                  <span className="inline-block h-2 w-2 rounded-full" style={{ background: tag?.color }} />
                  {p.label}
                </span>
                <span className="tabular font-mono text-xs">{fmtUsd(so.per.find((x) => x.vault === p.enforceVault)?.usd ?? 0)}</span>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
