import { Card, CardContent, CardHeader } from "./ui/card";
import { Badge } from "./ui/badge";
import { explorerTx, shortHash } from "@/lib/format";
import { type Model, tagOf, verdictsUpTo } from "@/lib/view";

export function Receipts({ model, idx }: { model: Model; idx: number }) {
  const rows = [...verdictsUpTo(model, idx)].reverse();
  const chainId = model.rec.meta.chainId;
  return (
    <Card>
      <CardHeader
        title="Receipts"
        hint="every allocator move: ActiveSet (approved), PolicyViolationRejected (soft reject), HookVerdict (shadow)"
        right={<Badge tone="neutral">{rows.length}</Badge>}
      />
      <CardContent className="max-h-[340px] overflow-auto p-0">
        {rows.length === 0 ? (
          <p className="p-4 text-sm text-muted">Nothing yet.</p>
        ) : (
          <table className="w-full min-w-[620px] text-sm">
            <thead className="sticky top-0 bg-card">
              <tr className="border-b border-border text-left text-[11px] uppercase tracking-wide text-muted">
                <th className="px-4 py-2 font-medium">Block</th>
                <th className="px-2 py-2 font-medium">Allocator</th>
                <th className="px-2 py-2 font-medium">Pool</th>
                <th className="px-2 py-2 font-medium">Result</th>
                <th className="px-2 py-2 font-medium">tick / prev / EMA / NAV</th>
                <th className="px-4 py-2 font-medium">Tx</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((v) => {
                const url = explorerTx(chainId, v.txHash);
                return (
                  <tr key={`${v.txHash}-${v.vault}`} className="border-b border-border last:border-0">
                    <td className="tabular px-4 py-2 font-mono text-xs">{v.blockNumber}</td>
                    <td className="whitespace-nowrap px-2 py-2">
                      <span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: tagOf(model, v.vault)?.color }} />
                      {v.allocatorLabel}
                    </td>
                    <td className="px-2 py-2 text-xs text-muted">{v.mode === "ENFORCE" ? "enforce" : "shadow"}</td>
                    <td className="px-2 py-2">
                      {v.approved ? (
                        <Badge tone="ok">APPROVED</Badge>
                      ) : v.mode === "SHADOW" ? (
                        <Badge tone="warn">EXECUTED · would reject {v.reason}</Badge>
                      ) : v.action === "REBASE" ? (
                        <Badge tone="warn">REBASE refused · {v.reason}</Badge>
                      ) : (
                        <Badge tone="bad">REJECTED · {v.reason}</Badge>
                      )}
                    </td>
                    <td className="tabular whitespace-nowrap px-2 py-2 font-mono text-xs">
                      {v.tick} / {v.prevClose} / {v.ema} / {v.navTick}
                    </td>
                    <td className="px-4 py-2 font-mono text-xs">
                      {url ? (
                        <a className="text-accent underline-offset-2 hover:underline" href={url} target="_blank" rel="noreferrer">
                          {shortHash(v.txHash)}
                        </a>
                      ) : (
                        <span className="text-muted">{shortHash(v.txHash)}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  );
}
