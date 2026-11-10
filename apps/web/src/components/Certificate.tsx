import { useEffect, useState } from "react";
import type { Model } from "@/lib/view";
import { Card, CardContent, CardHeader } from "./ui/card";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { fmtPct, fmtSigned, fmtUsd, shortAddr } from "@/lib/format";
import { REASON_TEXT } from "@/lib/constants";

/** SHA-256 of the recorded logs: anyone re-running the export gets the same fingerprint for the same run. */
function useFingerprint(model: Model): string | undefined {
  const [h, setH] = useState<string>();
  useEffect(() => {
    let alive = true;
    const data = new TextEncoder().encode(JSON.stringify(model.rec.logs));
    crypto.subtle
      .digest("SHA-256", data)
      .then((d) => alive && setH([...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("")))
      .catch(() => alive && setH(undefined));
    return () => {
      alive = false;
    };
  }, [model.rec.logs]);
  return h;
}

/**
 * Allocator record ("certificate"): the mandate it ran under, what it did, what the hook refused, what the
 * refusals saved, and how to recompute all of it from the logs.
 */
export function Certificate({ model, who }: { model: Model; who: string }) {
  const key = who.toLowerCase();
  const a = model.rec.meta.allocators.find(
    (x) => x.address.toLowerCase() === key || x.enforceVault.toLowerCase() === key || x.label.toLowerCase() === key,
  );
  const fp = useFingerprint(model);
  if (!a) return <div className="p-6 text-sm text-bad">No allocator "{who}" in this run.</div>;

  const e = model.report.leaderboard.find((k) => k.vault.toLowerCase() === a.enforceVault.toLowerCase());
  const s = model.report.shadow.find((k) => k.vault.toLowerCase() === a.shadowVault.toLowerCase());
  const rank = model.report.leaderboard.findIndex((k) => k.vault.toLowerCase() === a.enforceVault.toLowerCase()) + 1;
  const mine = model.report.verdicts.filter((v) => v.allocatorLabel === a.label && v.action !== "REBASE");
  const saved = model.report.blocked.perAllocator.find((p) => p.label === a.label)?.savedUsd ?? 0;
  const m = model.mandate;

  return (
    <div className="mx-auto max-w-[900px] space-y-4 print:max-w-none">
      <Card>
        <CardHeader title="Allocator record" hint="verifiable from on-chain logs of the recorded run" />
        <CardContent>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <div className="text-3xl font-black tracking-tight">{a.label}</div>
              <div className="font-mono text-xs text-muted">
                allocator {a.address} · ENFORCE vault {shortAddr(a.enforceVault)} · SHADOW twin {shortAddr(a.shadowVault)}
              </div>
            </div>
            <div className="text-right">
              <Badge tone={rank === 1 ? "ok" : "accent"}>rank #{rank} of {model.report.leaderboard.length}</Badge>
              <div className="mt-1 text-xs text-muted">{model.rec.meta.scenario} · {model.rec.meta.createdAt.slice(0, 10)}</div>
            </div>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="PnL (flow-adjusted)" value={e ? fmtSigned(e.pnl) : "—"} />
            <Stat label="Settled markout" value={e ? fmtSigned(e.settledMarkout) : "—"} />
            <Stat label="Time in range" value={e ? fmtPct(e.timeInBandPct) : "—"} />
            <Stat label="$ saved by the hook" value={fmtUsd(saved)} tone={saved > 0 ? "ok" : undefined} />
          </div>
          <div className="mt-3 text-xs text-muted">
            SHADOW twin with the same moves, unblocked: PnL {s ? fmtSigned(s.pnl) : "—"} · accepted {s?.accepted ?? 0} · would-reject{" "}
            {s?.rejectionsTotal ?? 0}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader title="Mandate it ran under" hint="set by the curator, enforced by the hook on every add / remove" />
        <CardContent>
          <ul className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
            <li>NAV band: −{m.premiumTolBps} / +{m.maxDiscountBps} bps</li>
            <li>|prevClose − EMA| ≤ {m.maxExecDeviationBps} bps</li>
            <li>|tick − prevClose| ≤ {m.maxIntraBlockBps} bps</li>
            <li>active width {m.minActiveWidth}–{m.maxActiveWidth} ticks, margin {m.activeMarginTicks}</li>
            <li>active value ≤ base value / {m.maxActiveRatio}</li>
            <li>cooldown {Math.round(m.activeCooldownSec / 3600)} h between range changes</li>
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader title={`Moves (${mine.length})`} hint="ENFORCE = what the pool allowed; SHADOW = the same move without the hook" />
        <CardContent>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted">
              <tr>
                <th className="py-1">block</th>
                <th>pool</th>
                <th>result</th>
                <th>tx</th>
              </tr>
            </thead>
            <tbody>
              {mine.map((v) => (
                <tr key={v.txHash + v.vault} className="border-t border-border">
                  <td className="py-1.5 font-mono text-xs">{v.blockNumber}</td>
                  <td className="text-xs text-muted">{v.mode === "ENFORCE" ? "enforce" : "shadow"}</td>
                  <td>
                    {v.approved ? (
                      <Badge tone="ok">APPROVED</Badge>
                    ) : (
                      <span title={v.reason ? REASON_TEXT[v.reason] : ""}>
                        <Badge tone={v.mode === "ENFORCE" ? "bad" : "warn"}>
                          {v.mode === "ENFORCE" ? "REJECTED" : "would reject"} · {v.reason}
                        </Badge>
                      </span>
                    )}
                  </td>
                  <td className="font-mono text-xs text-muted">{v.txHash.slice(0, 12)}…</td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader title="Verify it yourself" hint="same code as this page (@substrate/adherence computeReport)" />
        <CardContent>
          <div className="text-xs text-muted">recording fingerprint (SHA-256 of the logs)</div>
          <div className="break-all font-mono text-xs">{fp ?? "computing…"}</div>
          <pre className="mt-3 overflow-x-auto rounded-lg bg-card-2 p-3 text-xs">{`git clone --recurse-submodules https://github.com/Szczepoo13/Substrate.git && cd Substrate && pnpm install
make fork            # terminal 1: mainnet fork, chain id 1
make deploy && make demo
pnpm --filter @substrate/adherence cli -- --json   # same numbers as this page`}</pre>
          <div className="mt-3 print:hidden">
            <Button size="sm" onClick={() => window.print()}>
              Print / save as PDF
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "ok" }) {
  return (
    <div className="rounded-lg bg-card-2 p-3">
      <div className="text-[11px] uppercase tracking-wide text-muted">{label}</div>
      <div className={`tabular mt-1 font-mono text-base font-semibold ${tone === "ok" ? "text-ok" : ""}`}>{value}</div>
    </div>
  );
}
