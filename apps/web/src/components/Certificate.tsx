import { useEffect, useState, type ReactNode } from "react";
import { Printer } from "lucide-react";
import type { Model } from "@/lib/view";
import { fmtPct, fmtUsd, fmtUsdSigned, shortAddr, weiToNumber } from "@/lib/format";
import { REASON_TEXT } from "@/lib/constants";
import { reasonsPlain } from "@/lib/glossary";
import { cn } from "@/lib/utils";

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

function H2({ children }: { children: ReactNode }) {
  return <h2 className="font-display mb-3 mt-10 text-lg font-semibold">{children}</h2>;
}

/**
 * Allocator record: the mandate it ran under, what it did, what the hook refused, what the refusals saved, and how
 * to recompute all of it from the logs.
 */
export function Certificate({ model, who }: { model: Model; who: string }) {
  const key = who.toLowerCase();
  const a = model.rec.meta.allocators.find(
    (x) => x.address.toLowerCase() === key || x.enforceVault.toLowerCase() === key || x.label.toLowerCase() === key,
  );
  const fp = useFingerprint(model);
  if (!a) return <p className="py-10 text-sm text-bad">No allocator "{who}" in this run.</p>;

  const e = model.report.leaderboard.find((k) => k.vault.toLowerCase() === a.enforceVault.toLowerCase());
  const s = model.report.shadow.find((k) => k.vault.toLowerCase() === a.shadowVault.toLowerCase());
  const rank = model.report.leaderboard.findIndex((k) => k.vault.toLowerCase() === a.enforceVault.toLowerCase()) + 1;
  const mine = model.report.verdicts.filter((v) => v.allocatorLabel === a.label && v.action !== "REBASE");
  const saved = model.report.blocked.perAllocator.find((p) => p.label === a.label)?.savedUsd ?? 0;
  const m = model.mandate;

  return (
    <article className="mx-auto max-w-[760px] py-6 print:max-w-none">
      <p className="text-sm text-muted">
        Allocator record from the {model.rec.meta.scenario} run, {model.rec.meta.createdAt.slice(0, 10)}
      </p>
      <h1 className="font-display mt-2 text-4xl font-semibold">{a.label}</h1>
      <p className="mt-1 text-sm text-muted">
        Rank {rank} of {model.report.leaderboard.length} on the protected pool.
      </p>

      <dl className="mt-8 grid grid-cols-2 gap-6 sm:grid-cols-4">
        <Stat label="PnL at NAV" value={e ? fmtUsdSigned(e.pnl) : "–"} bad={!!e && BigInt(e.pnl) < 0n} />
        <Stat label="Settled markout" value={e ? fmtUsdSigned(e.settledMarkout) : "–"} bad={!!e && BigInt(e.settledMarkout) < 0n} />
        <Stat label="Time in range" value={e ? fmtPct(e.timeInBandPct) : "–"} />
        <Stat label="Saved by the hook" value={fmtUsd(saved)} />
      </dl>
      {e && (
        <p className="tabular mt-4 text-sm text-muted">
          Its own liquidity within 10 and 25 bps of NAV: {fmtUsd(weiToNumber(e.depth10))} and {fmtUsd(weiToNumber(e.depth25))}. Moves rejected:{" "}
          {e.rejectionsTotal ? `${e.rejectionsTotal} (${reasonsPlain(e.rejections)})` : "none"}.
        </p>
      )}
      <p className="mt-4 text-sm text-muted">
        The same moves on the unprotected twin: PnL {s ? fmtUsdSigned(s.pnl) : "–"}, {s?.rejectionsTotal ?? 0} of them would have been rejected.
      </p>

      <H2>Mandate it ran under</H2>
      <ul className="space-y-1 text-sm">
        <li>
          sUSDe trades at most {m.maxDiscountBps} bps below NAV and {m.premiumTolBps} bps above it.
        </li>
        <li>Last block close within {m.maxExecDeviationBps} bps of the price memory.</li>
        <li>No more than {m.maxIntraBlockBps} bps of movement inside the block.</li>
        <li>
          Active range {m.minActiveWidth} to {m.maxActiveWidth} ticks (≈ bps) wide, covering price, memory and NAV with {m.activeMarginTicks} bps to spare.
        </li>
        <li>Active position at most 1/{m.maxActiveRatio} of the base.</li>
        <li>{Math.round(m.activeCooldownSec / 3600)} h between range changes.</li>
      </ul>

      <H2>Moves</H2>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-muted">
            <th className="pb-2 font-normal">Block</th>
            <th className="pb-2 font-normal">Pool</th>
            <th className="pb-2 font-normal">Result</th>
          </tr>
        </thead>
        <tbody>
          {mine.map((v) => (
            <tr key={v.txHash + v.vault} className="border-t border-border">
              <td className="tabular py-2 text-muted">{v.blockNumber}</td>
              <td className="py-2 text-muted">{v.mode === "ENFORCE" ? "Protected" : "Unprotected twin"}</td>
              <td className="py-2">
                {v.approved ? (
                  <span className="text-ok">Approved</span>
                ) : (
                  <>
                    <span className={v.mode === "ENFORCE" ? "text-bad" : ""}>{v.mode === "ENFORCE" ? "Rejected" : "Executed, would be rejected"}</span>
                    <span className="text-muted">{v.reason ? `, ${REASON_TEXT[v.reason]}` : ""}</span>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <H2>Check it yourself</H2>
      <p className="text-sm text-muted">Recording fingerprint (SHA-256 of the logs)</p>
      <p className="mt-1 break-all font-mono text-xs">{fp ?? "computing…"}</p>
      <pre className="mt-4 overflow-x-auto rounded-xl bg-card-2 p-4 text-xs leading-relaxed">{`git clone --recurse-submodules https://github.com/Szczepoo13/Substrate.git && cd Substrate && pnpm install
make fork            # terminal 1: mainnet fork, chain id 1
make deploy && make demo
pnpm --filter @substrate/adherence cli -- --json   # same numbers as this page`}</pre>
      <p className="mt-4 break-all text-sm text-muted">
        Allocator <span className="font-mono">{a.address}</span>. Protected vault <span className="font-mono">{shortAddr(a.enforceVault)}</span>, twin{" "}
        <span className="font-mono">{shortAddr(a.shadowVault)}</span>.
      </p>
      <button
        onClick={() => window.print()}
        className="mt-6 inline-flex items-center gap-2 rounded-full bg-fg px-4 py-2 text-sm font-medium text-bg transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.97] print:hidden"
      >
        <Printer size={15} /> Print or save as PDF
      </button>
    </article>
  );
}

function Stat({ label, value, bad }: { label: string; value: string; bad?: boolean }) {
  return (
    <div>
      <dt className="text-sm text-muted">{label}</dt>
      <dd className={cn("font-display tabular mt-1 text-2xl font-semibold", bad && "text-bad")}>{value}</dd>
    </div>
  );
}
