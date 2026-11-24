import { motion } from "motion/react";
import { useState, type ReactNode } from "react";
import { ArrowUpRight } from "lucide-react";
import { REASON_PLAIN, REASON_TEXT } from "@/lib/constants";
import { explorerTx, fmtNav, fmtPct, fmtUsdSigned, reasonsOf, shortAddr, shortHash } from "@/lib/format";
import { num, str } from "@/lib/events";
import { cn } from "@/lib/utils";
import { reasonsPlain } from "@/lib/glossary";
import { Term } from "./Term";
import { eventsUpTo, hrefWith, movesUpTo, type Model, tagOf, verdictsUpTo } from "@/lib/view";

const TABS = ["Allocators", "Moves", "AI agent", "Reactive"] as const;
type TabName = (typeof TABS)[number];
const LEDE: Record<TabName, string> = {
  Allocators: "Three allocators ran the same script on both pools. The numbers are for the protected pool, over the whole run.",
  Moves: "Every liquidity move so far, newest first, on both pools.",
  "AI agent": "What the agent read, what it proposed, and what the hook said.",
  Reactive: "Fair-value updates relayed from Ethereum, and base ranges re-centred when the price came back.",
};

/** Everything below the story, one tab at a time. */
export function Details({ model, idx }: { model: Model; idx: number }) {
  const [tab, setTab] = useState<TabName>("Allocators");
  return (
    <section aria-label="Details">
      <h2 className="font-display mb-3 text-2xl font-semibold">Who did what</h2>
      <div className="-mx-4 flex gap-5 overflow-x-auto whitespace-nowrap border-b border-border px-4 text-sm font-medium sm:mx-0 sm:px-0" role="tablist">
        {TABS.map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={cn("relative pb-2.5 transition-colors duration-150", tab === t ? "text-fg" : "text-muted hover:text-fg")}
          >
            {t}
            {tab === t && (
              <motion.span layoutId="details-tab" className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-fg" transition={{ type: "spring", duration: 0.3, bounce: 0 }} />
            )}
          </button>
        ))}
      </div>
      <div className="pt-4" role="tabpanel">
        <p className="mb-3 text-sm text-muted">{LEDE[tab]}</p>
        {tab === "Allocators" && <Allocators model={model} idx={idx} />}
        {tab === "Moves" && <Moves model={model} idx={idx} />}
        {tab === "AI agent" && <Agent model={model} idx={idx} />}
        {tab === "Reactive" && <Reactive model={model} idx={idx} />}
      </div>
    </section>
  );
}

function Dot({ color }: { color?: string }) {
  return <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: color ?? "var(--muted)" }} />;
}

function Th({ children, right, hideSm }: { children: ReactNode; right?: boolean; hideSm?: boolean }) {
  return <th className={cn("pb-2 text-xs font-normal text-muted", right ? "text-right" : "text-left", hideSm && "hidden sm:table-cell")}>{children}</th>;
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="py-6 text-sm text-muted">{children}</p>;
}

function Allocators({ model, idx }: { model: Model; idx: number }) {
  const migrations = eventsUpTo(model, idx, "Migrated");
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr>
            <Th>
              <Term k="allocator">Allocator</Term>
            </Th>
            <Th right>
              <Term k="pnl">Profit at NAV</Term>
            </Th>
            <Th right hideSm>
              <Term k="markout">Markout</Term>
            </Th>
            <Th right hideSm>
              <Term k="timeInRange">Time in range</Term>
            </Th>
            <Th right>Moves refused</Th>
            <Th right>{""}</Th>
          </tr>
        </thead>
        <tbody>
          {model.report.leaderboard.map((r) => (
            <tr key={r.vault} className="border-t border-border">
              <td className="py-3">
                <span className="flex items-center gap-2 font-medium">
                  <Dot color={tagOf(model, r.vault)?.color} />
                  {r.label}
                </span>
              </td>
              <td className={cn("tabular py-3 text-right", BigInt(r.pnl) < 0n && "text-bad")}>{fmtUsdSigned(r.pnl)}</td>
              <td className={cn("tabular hidden py-3 text-right sm:table-cell", BigInt(r.settledMarkout) < 0n && "text-bad")}>{fmtUsdSigned(r.settledMarkout)}</td>
              <td className="tabular hidden py-3 text-right sm:table-cell">{fmtPct(r.timeInBandPct)}</td>
              <td className="tabular py-3 text-right" title={reasonsOf(r.rejections)}>
                {r.rejectionsTotal}
                {r.rejectionsTotal > 0 && <span className="ml-1.5 hidden text-muted md:inline">{reasonsPlain(r.rejections)}</span>}
              </td>
              <td className="py-3 text-right">
                <a
                  href={hrefWith({ cert: r.address, step: null, stage: null })}
                  className="inline-flex items-center gap-0.5 text-muted transition-colors duration-150 hover:text-fg"
                >
                  Record <ArrowUpRight size={12} />
                </a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {migrations.map((e) => (
        <p key={`${e.txHash}-${e.logIndex}`} className="mt-3 text-sm text-muted">
          The owner moved capital from <span className="text-fg">{tagOf(model, e.address)?.label ?? shortAddr(e.address)}</span> to{" "}
          <span className="text-fg">{tagOf(model, str(e.args.to))?.label ?? shortAddr(str(e.args.to))}</span> at block {e.blockNumber.toString()}. Exits
          are never checked, so nobody can block them.
        </p>
      ))}
    </div>
  );
}

function TxLink({ chainId, hash }: { chainId: number; hash: string }) {
  const url = explorerTx(chainId, hash);
  if (!url) return <span className="font-mono text-xs text-muted">{shortHash(hash)}</span>;
  return (
    <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-mono text-xs text-muted transition-colors duration-150 hover:text-fg">
      {shortHash(hash)} <ArrowUpRight size={12} />
    </a>
  );
}

function Moves({ model, idx }: { model: Model; idx: number }) {
  const rows = [...verdictsUpTo(model, idx)].reverse();
  const chainId = model.rec.meta.chainId;
  if (!rows.length) return <Empty>No moves yet.</Empty>;
  return (
    <div className="max-h-[360px] overflow-auto">
      <table className="w-full min-w-[560px] text-sm">
        <thead className="sticky top-0 bg-bg">
          <tr>
            <Th>Block</Th>
            <Th>Allocator</Th>
            <Th>Pool</Th>
            <Th>Result</Th>
            <Th right>Tx</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((v) => (
            <tr key={`${v.txHash}-${v.vault}`} className="border-t border-border">
              <td className="tabular py-2.5 text-muted">{v.blockNumber}</td>
              <td className="py-2.5">
                <span className="flex items-center gap-2">
                  <Dot color={tagOf(model, v.vault)?.color} />
                  {v.allocatorLabel}
                </span>
              </td>
              <td className="py-2.5 text-muted">{v.mode === "ENFORCE" ? "Protected" : "Unprotected twin"}</td>
              <td className="py-2.5">
                {v.approved ? (
                  <span className="text-ok">Approved</span>
                ) : v.mode === "SHADOW" ? (
                  <span className="text-muted">Executed, would be rejected</span>
                ) : v.action === "REBASE" ? (
                  <span className="text-muted">Rebase skipped{v.reason ? `, ${REASON_TEXT[v.reason]}` : ""}</span>
                ) : (
                  <span>
                    <span className="text-bad">Rejected</span>
                    <span className="text-muted">{v.reason ? `, ${REASON_TEXT[v.reason]}` : ""}</span>
                  </span>
                )}
              </td>
              <td className="py-2.5 text-right">
                <TxLink chainId={chainId} hash={v.txHash} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Agent({ model, idx }: { model: Model; idx: number }) {
  const entries = model.rec.agent.filter((a) => a.step <= idx);
  const cur = entries.at(-1);
  if (!cur) return <Empty>The AI agent hasn't acted yet.</Empty>;
  const label = model.rec.meta.allocators.find((a) => /agent|ai/i.test(a.label))?.label ?? "AI agent";
  const block = model.rec.frames[cur.step]?.blockNumber;
  const moves = block ? movesUpTo(model, idx).filter((v) => v.allocatorLabel === label && v.blockNumber === block) : [];
  const protectedMove = moves.find((v) => v.mode === "ENFORCE");
  return (
    <div className="max-w-2xl space-y-4">
      <div>
        <p className="text-sm text-muted">The news it read</p>
        <blockquote className="font-display mt-1 text-xl">“{cur.news}”</blockquote>
      </div>
      <div>
        <p className="text-sm text-muted">What it decided</p>
        <p className="mt-1 text-sm leading-relaxed">{cur.rationale}</p>
      </div>
      {protectedMove && (
        <p className="text-sm">
          {protectedMove.approved ? (
            <span className="text-ok">The hook approved it.</span>
          ) : (
            <span>
              <span className="text-bad">The hook rejected it.</span>
              <span className="text-muted">{protectedMove.reason ? ` ${REASON_PLAIN[protectedMove.reason]}` : ""}</span>
            </span>
          )}
        </p>
      )}
      <p className="text-sm text-muted">The agent is untrusted on purpose. It can only propose a range, and the hook decides.</p>
    </div>
  );
}

function Reactive({ model, idx }: { model: Model; idx: number }) {
  const chainId = model.rec.meta.chainId;
  // the oracle checkpoints on every update; only a change of NAV is news
  const navs = eventsUpTo(model, idx, "NavCheckpoint")
    .filter((e) => e.address.toLowerCase() === model.rec.meta.oracle.toLowerCase())
    .filter((e, i, all) => i === 0 || !!e.args.capped || str(e.args.rate) !== str(all[i - 1].args.rate));
  // who re-centred a base: the Reactive RebaseTrigger (its Triggered event is in the same tx), an allocator, or anyone
  const viaReactive = new Set(eventsUpTo(model, idx, "Triggered").map((e) => e.txHash));
  const allocators = new Map(model.rec.meta.allocators.map((a) => [a.address.toLowerCase(), a.label]));
  const callerOf = (e: (typeof navs)[number]) => {
    const c = str(e.args.caller);
    if (viaReactive.has(e.txHash)) return "by Reactive RebaseTrigger";
    const a = allocators.get(c.toLowerCase());
    return a ? `by ${a}` : `by ${shortAddr(c)}`;
  };
  const rebases = eventsUpTo(model, idx, "BaseRebased");
  const items = [...navs.map((e) => ({ e, kind: "nav" as const })), ...rebases.map((e) => ({ e, kind: "rebase" as const }))].sort((a, b) =>
    a.e.blockNumber === b.e.blockNumber ? b.e.logIndex - a.e.logIndex : a.e.blockNumber < b.e.blockNumber ? 1 : -1,
  ); // newest first, also within a block
  if (!items.length) return <Empty>No NAV updates or rebases yet. Reactive relays NAV from Ethereum and re-centres base ranges when price returns to NAV.</Empty>;
  return (
    <ul className="max-h-[360px] overflow-auto text-sm">
      {items.map(({ e, kind }) => {
        const tag = kind === "rebase" ? tagOf(model, e.address) : undefined;
        return (
          <li key={`${e.txHash}-${e.logIndex}`} className="flex items-center justify-between gap-4 border-t border-border py-2.5 first:border-0">
            <span className="flex items-center gap-2">
              {kind === "nav" ? (
                <>
                  NAV update <span className="tabular text-muted">{fmtNav(str(e.args.rate))} USDe{e.args.capped ? ", capped" : ""}</span>
                </>
              ) : (
                <>
                  <Dot color={tag?.color} />
                  Base re-centred
                  <span className="text-muted">
                    {tag ? `${tag.label}, ${tag.mode === "ENFORCE" ? "protected" : "twin"}` : shortAddr(e.address)}, ticks {num(e.args.L)} to {num(e.args.U)},{" "}
                    {callerOf(e)}
                  </span>
                </>
              )}
            </span>
            <span className="flex shrink-0 items-center gap-3">
              <span className="tabular text-muted">block {e.blockNumber.toString()}</span>
              <TxLink chainId={chainId} hash={e.txHash} />
            </span>
          </li>
        );
      })}
    </ul>
  );
}
