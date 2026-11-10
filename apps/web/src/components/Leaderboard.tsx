import type { ReasonName } from "@adh/types.ts";
import { Card, CardContent, CardHeader } from "./ui/card";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Tip } from "./ui/tooltip";
import { fmtPct, fmtSigned, fmtToken, shortAddr } from "@/lib/format";
import { str } from "@/lib/events";
import { eventsUpTo, type Model, tagOf, hrefWith } from "@/lib/view";

export function Leaderboard({ model, live }: { model: Model; live: boolean }) {
  const rows = model.report.leaderboard;
  return (
    <Card>
      <CardHeader
        title="Allocator leaderboard"
        hint={live ? "ENFORCE vaults, recomputed every block from logs" : "ENFORCE vaults over the whole run, recomputable from on-chain logs"}
      />
      <CardContent className="overflow-x-auto p-0">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b border-border text-left text-[11px] uppercase tracking-wide text-muted">
              <th className="px-4 py-2 font-medium">#</th>
              <th className="px-2 py-2 font-medium">Allocator</th>
              <th className="px-2 py-2 text-right font-medium">PnL at NAV</th>
              <th className="px-2 py-2 text-right font-medium">Settled markout</th>
              <th className="px-2 py-2 text-right font-medium">Time in range</th>
              <th className="px-2 py-2 text-right font-medium">Depth ±10 / ±25 bps</th>
              <th className="px-2 py-2 text-right font-medium">Moves</th>
              <th className="px-4 py-2 font-medium">Rejections</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.vault} className="border-b border-border last:border-0">
                <td className="px-4 py-2.5 font-semibold tabular">{i + 1}</td>
                <td className="px-2 py-2.5">
                  <div className="flex items-center gap-2 font-medium">
                    <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: tagOf(model, r.vault)?.color }} />
                    {r.label}
                  </div>
                  <div className="font-mono text-[11px] text-muted">
                    {shortAddr(r.vault)} ·{" "}
                    <a className="underline hover:text-fg" href={hrefWith({ cert: r.address, step: null, stage: null })}>
                      record
                    </a>
                  </div>
                </td>
                <td className={`tabular px-2 py-2.5 text-right font-mono ${BigInt(r.pnl) < 0n ? "text-bad" : "text-ok"}`}>{fmtSigned(r.pnl)}</td>
                <td className={`tabular px-2 py-2.5 text-right font-mono ${BigInt(r.settledMarkout) < 0n ? "text-bad" : ""}`}>{fmtSigned(r.settledMarkout)}</td>
                <td className="tabular px-2 py-2.5 text-right">{fmtPct(r.timeInBandPct)}</td>
                <td className="tabular px-2 py-2.5 text-right font-mono text-xs">
                  {fmtToken(r.depth10, "")} / {fmtToken(r.depth25, "")}
                </td>
                <td className="tabular px-2 py-2.5 text-right">{r.accepted}</td>
                <td className="px-4 py-2.5">
                  <div className="flex flex-wrap gap-1">
                    {r.rejectionsTotal === 0 ? (
                      <Badge tone="ok">none</Badge>
                    ) : (
                      (Object.entries(r.rejections) as [ReasonName, number][]).map(([k, n]) => (
                        <Badge key={k} tone="bad">
                          {k} ×{n}
                        </Badge>
                      ))
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}

export function MigratePanel({ model, idx, live }: { model: Model; idx: number; live: boolean }) {
  const migrations = eventsUpTo(model, idx, "Migrated");
  const best = model.report.leaderboard[0];
  return (
    <Card>
      <CardHeader title="Curator: migrateTo" hint="move an owner's capital to a better allocator in one call" />
      <CardContent className="space-y-3">
        {migrations.length === 0 ? (
          <p className="text-sm text-muted">No migration yet.</p>
        ) : (
          migrations.map((e) => {
            const from = tagOf(model, e.address);
            const to = tagOf(model, str(e.args.to));
            return (
              <div key={`${e.txHash}-${e.logIndex}`} className="rounded-lg bg-card-2 p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  <span>{from?.label ?? shortAddr(e.address)}</span>
                  <span className="text-muted">→</span>
                  <span className="text-ok">{to?.label ?? shortAddr(str(e.args.to))}</span>
                </div>
                <div className="mt-1 font-mono text-[11px] text-muted">block {e.blockNumber.toString()} · owner exit, nothing checked, can't be blocked</div>
              </div>
            );
          })
        )}
        {best && (
          <div className="flex items-center justify-between gap-2 text-sm">
            <span className="text-muted">
              Best now: <span className="font-medium text-fg">{best.label}</span>
            </span>
            {live && (
              <Tip content="Connect the owner's wallet to call migrateTo(bestVault, expectedAllocator). Wallet connection isn't wired in this build.">
                <span>
                  <Button size="sm" disabled>
                    Migrate to {best.label}
                  </Button>
                </span>
              </Tip>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
