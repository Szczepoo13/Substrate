import { Card, CardContent, CardHeader } from "./ui/card";
import { Badge } from "./ui/badge";
import { chainName, explorerTx, fmtNav, shortAddr, shortHash } from "@/lib/format";
import { num, str } from "@/lib/events";
import { eventsUpTo, type Model, tagOf } from "@/lib/view";

export function ReactivePanel({ model, idx }: { model: Model; idx: number }) {
  const chainId = model.rec.meta.chainId;
  const navs = eventsUpTo(model, idx, "NavCheckpoint").filter((e) => e.address.toLowerCase() === model.rec.meta.oracle.toLowerCase());
  const rebases = eventsUpTo(model, idx, "BaseRebased");
  const items = [
    ...navs.map((e) => ({ e, kind: "nav" as const })),
    ...rebases.map((e) => ({ e, kind: "rebase" as const })),
  ].sort((a, b) => (a.e.blockNumber === b.e.blockNumber ? b.e.logIndex - a.e.logIndex : a.e.blockNumber < b.e.blockNumber ? 1 : -1)); // newest first, also within a block

  return (
    <Card>
      <CardHeader
        title="Reactive Network"
        hint="NAV relayed from Ethereum; RebaseTrigger re-centres bases when price returns to NAV"
        right={<Badge tone={chainId === 1 || chainId === 31337 ? "neutral" : "accent"}>{chainName(chainId)}</Badge>}
      />
      <CardContent className="max-h-[340px] space-y-2 overflow-auto">
        {items.length === 0 && <p className="text-sm text-muted">No NAV checkpoints or rebases yet.</p>}
        {items.map(({ e, kind }) => {
          const url = explorerTx(chainId, e.txHash);
          const tx = url ? (
            <a className="text-accent hover:underline" href={url} target="_blank" rel="noreferrer">
              {shortHash(e.txHash)}
            </a>
          ) : (
            <span>{chainId === 1 ? "local fork" : shortHash(e.txHash)}</span>
          );
          if (kind === "nav") {
            return (
              <div key={`${e.txHash}-${e.logIndex}`} className="rounded-lg bg-card-2 px-3 py-2 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">NAV checkpoint</span>
                  {e.args.capped ? <Badge tone="warn">capped</Badge> : <Badge tone="ok">accepted</Badge>}
                </div>
                <div className="tabular mt-0.5 font-mono text-xs text-muted">
                  {fmtNav(str(e.args.rate))} USDe / sUSDe · block {e.blockNumber.toString()} · {tx}
                </div>
              </div>
            );
          }
          const tag = tagOf(model, e.address);
          return (
            <div key={`${e.txHash}-${e.logIndex}`} className="rounded-lg bg-card-2 px-3 py-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">
                  Base rebased · {tag?.label ?? shortAddr(e.address)} {tag && <span className="text-xs text-muted">({tag.mode.toLowerCase()})</span>}
                </span>
                <span className="font-mono text-xs text-muted">[{num(e.args.L)}, {num(e.args.U)})</span>
              </div>
              <div className="mt-0.5 font-mono text-xs text-muted">
                caller {shortAddr(str(e.args.caller))} · block {e.blockNumber.toString()} · {tx}
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
