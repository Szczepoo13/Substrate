import { Card, CardContent, CardHeader } from "./ui/card";
import { Badge } from "./ui/badge";
import { type Model, verdictsUpTo } from "@/lib/view";

interface PlanLike {
  tickLower?: number | string;
  tickUpper?: number | string;
  liquidity?: string;
  expectedTick?: number | string;
  maxTickSlippage?: number | string;
}

export function AgentPanel({ model, idx }: { model: Model; idx: number }) {
  const entries = model.rec.agent.filter((a) => a.step <= idx);
  const cur = entries[entries.length - 1];
  const agentLabel = model.rec.meta.allocators.find((a) => /agent|ai/i.test(a.label))?.label ?? "AI agent";
  const block = cur ? model.rec.frames[cur.step]?.blockNumber : undefined;
  const outcome = block ? verdictsUpTo(model, idx).filter((v) => v.allocatorLabel === agentLabel && v.blockNumber === block) : [];
  const plan = (cur?.plan ?? {}) as PlanLike;

  return (
    <Card>
      <CardHeader
        title="AI allocator"
        hint="deliberately untrusted: its only permission is setActive"
        right={cur && <Badge tone="neutral">{cur.mode}</Badge>}
      />
      <CardContent className="space-y-3">
        {!cur ? (
          <p className="text-sm text-muted">The agent hasn't acted yet.</p>
        ) : (
          <>
            <div>
              <div className="mb-1 flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-muted">
                News input <Badge tone="warn">untrusted</Badge>
              </div>
              <blockquote className="rounded-lg border-l-4 border-warn bg-warn-bg px-3 py-2 text-sm font-medium">“{cur.news}”</blockquote>
            </div>
            <div>
              <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted">Agent's reasoning</div>
              <p className="text-sm">{cur.rationale}</p>
            </div>
            <div className="tabular grid grid-cols-2 gap-2 font-mono text-xs">
              <div className="rounded-md bg-card-2 px-2 py-1">
                <div className="text-[10px] uppercase text-muted">range</div>[{String(plan.tickLower)}, {String(plan.tickUpper)})
              </div>
              <div className="rounded-md bg-card-2 px-2 py-1">
                <div className="text-[10px] uppercase text-muted">expected tick ± slip</div>
                {String(plan.expectedTick)} ± {String(plan.maxTickSlippage)}
              </div>
            </div>
            {outcome.length > 0 && (
              <div className="space-y-1 text-sm">
                {outcome.map((v) => (
                  <div key={v.vault} className="flex items-center gap-2">
                    <span className="w-16 text-xs text-muted">{v.mode === "ENFORCE" ? "enforce" : "shadow"}</span>
                    {v.mode === "ENFORCE" ? (
                      v.approved ? <Badge tone="ok">APPROVED</Badge> : <Badge tone="bad">REJECTED · {v.reason}</Badge>
                    ) : (
                      <Badge tone="warn">EXECUTED</Badge>
                    )}
                  </div>
                ))}
              </div>
            )}
            <p className="text-[11px] text-muted">The guarantee comes from the hook, not from the agent.</p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
