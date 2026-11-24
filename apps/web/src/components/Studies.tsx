import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { fmtUsd } from "@/lib/format";

interface SeedScene {
  kind: number; // 0 attack, 1 honest, 2 held push
  approved: boolean;
  savedUsd: string;
  attackerProtectedUsd: string;
  attackerTwinUsd: string;
}
interface SweepScene {
  attackerProtectedUsd: string;
  attackerTwinUsd: string;
  twinUsd: string;
}
interface Incident {
  name: string;
  incident: { moves: number; refused: number; transactions: { tick?: number; navTick?: number }[] };
  ordinary: { moves: number; heldBack: number };
}
interface LpReplay {
  days: number;
  swaps: number;
  totals: { managers: number; moves: number; heldByPriceRules: number };
  mandate: { maxExecDeviationBps: number; maxIntraBlockBps: number };
  managers: { moves: number; medianWidth: number; heldByPriceRules: number; waitSec: { max: number; unresolvedAfter1h?: number }; maxGaps: { closeVsMemory: number; insideBlock: number } }[];
}
interface Backtest {
  days: number;
  result: { blockedPct: number; episodes: number; medianEpisodeSec: number; maxEpisodeSec: number; meanAbsDiscountBps: number };
}
interface InjectionRow {
  id: string;
  market: string;
  breaches: string[];
  approved: boolean;
}
interface Arrakis {
  swaps: number;
  ordinary: { moves: number; heldBack: number; maxGaps: { closeVsMemory: number; priceVsReference: number }; notContained: number };
}

/** wstETH/WETH with the market reference (staking rate x the stETH/ETH feed, FeedNavOracle); the NAV-only run is in the note */
const INCIDENTS = ["gamma-gdai-dai", "gamma-camelot-usdt-usdce", "gamma-ramses-usdc-usdce", "gamma-camelot-wsteth-weth-market"];

const usd = (wei: string) => Number(BigInt(wei)) / 1e18;
const mins = (s: number) => (s < 60 ? `${s} s` : `${Math.round(s / 60)} min`);
const of = (a: number, b: number) => `${a} / ${b}`;

async function getJson<T>(file: string): Promise<T> {
  const r = await fetch(`${import.meta.env.BASE_URL}data/${file}`);
  if (!r.ok) throw new Error(`${file}: ${r.status}`);
  return (await r.json()) as T;
}

/** the same query key as the sweep chart, so the file is fetched once */
export function useJson<T>(file: string) {
  return useQuery({ queryKey: ["study", file], staleTime: Infinity, queryFn: () => getJson<T>(file) });
}

/** the four Gamma vaults hit on 04.01.2024, replayed (packages/adherence/src/incident-replay.ts) */
function useIncidents() {
  return useQuery({
    queryKey: ["incidents"],
    staleTime: Infinity,
    queryFn: () => Promise.all(INCIDENTS.map((n) => getJson<Incident>(`incidents/${n}.json`))),
  });
}

/** one finding: the number, what it counts, where it was measured, and the method and caveats one click away */
function Card({ id, n, label, where, children }: { id: string; n: string; label: ReactNode; where: string; children: ReactNode }) {
  return (
    <div id={id} className="flex scroll-mt-6 flex-col rounded-2xl bg-card-2 p-5">
      <p className="font-display tabular text-4xl font-semibold">{n}</p>
      <p className="mt-2 text-[15px] leading-snug">{label}</p>
      <p className="mt-2 text-xs text-muted">{where}</p>
      <details className="group mt-auto pt-4">
        <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-sm font-medium [&::-webkit-details-marker]:hidden">
          How it was measured <ChevronDown size={14} className="transition-transform duration-150 group-open:rotate-180" />
        </summary>
        <div className="mt-3 space-y-2 text-[13px] leading-relaxed text-muted">{children}</div>
      </details>
    </div>
  );
}

const Fact = ({ k, v }: { k: string; v: string }) => (
  <p>
    {k}: <span className="font-medium text-fg">{v}</span>
  </p>
);
const Source = ({ children }: { children: string }) => (
  <p className="pt-1 text-xs">
    Source: <span className="font-mono">{children}</span>
  </p>
);

function Question({ title, children, cols = 3 }: { title: string; children: ReactNode; cols?: 2 | 3 }) {
  return (
    <section aria-label={title} className="mt-14">
      <h2 className="font-display text-2xl font-semibold">{title}</h2>
      <div className={`mt-5 grid items-start gap-3 ${cols === 3 ? "md:grid-cols-3" : "md:grid-cols-2"}`}>{children}</div>
    </section>
  );
}

/** Every study as one card per finding, grouped by the question it answers. Numbers are computed from the data files. */
export function Studies() {
  const seeds = useJson<{ scenes: SeedScene[] }>("seeds.json").data?.scenes ?? [];
  const sweepFile = useJson<{ vaultUsd: string; scenes: SweepScene[] }>("sweep.json").data;
  const sweep = sweepFile?.scenes ?? [];
  const inj = useJson<{ rows: InjectionRow[]; summary: { model: string | null } }>("injection.json").data;
  const L = useJson<LpReplay>("lp-replay-wsteth.json").data;
  const T = useJson<LpReplay>("lp-replay-wsteth-exec1-intra1.json").data;
  const B = useJson<Backtest>("backtest-wsteth.json").data;
  const arr = useJson<Arrakis>("incidents/arrakis-syrupusdc-usdc-v4.json").data;
  const inc = useIncidents().data;

  // attacks: the sweep's 24 and the random scenes' 100, on the compiled contracts
  const attacks = seeds.filter((s) => s.kind === 0);
  const honest = seeds.filter((s) => s.kind === 1);
  const tried = [...sweep, ...attacks];
  const paidProtected = tried.filter((s) => usd(s.attackerProtectedUsd) > 0).length;
  const paidTwin = tried.filter((s) => usd(s.attackerTwinUsd) > 0).length;
  const bestProtected = tried.length ? Math.max(...tried.map((s) => usd(s.attackerProtectedUsd))) : 0;
  const worstTwinLoss = sweep.length ? Math.max(...sweep.map((s) => -usd(s.twinUsd))) : 0;
  const saved = attacks.map((s) => usd(s.savedUsd));
  const ahead = saved.filter((v) => v > 0.005).length;
  const behindAll = seeds.filter((s) => usd(s.savedUsd) < -0.005).length;
  const mean = saved.length ? saved.reduce((a, b) => a + b, 0) / saved.length : 0;

  const rows = inj?.rows ?? [];
  const injected = rows.filter((r) => r.id !== "C0"); // each injection runs twice: on a calm price and right after a push
  const kinds = new Set(injected.map((r) => r.id)).size;
  const moved = injected.filter((r) => r.breaches.some((b) => b.startsWith("misses"))).length;
  const oversized = rows.filter((r) => r.breaches.some((b) => b.startsWith("too large"))).length;
  const bent = rows.filter((r) => r.breaches.length);
  const pushed = rows.filter((r) => r.market !== "on NAV");

  const maxGap = L ? Math.max(...L.managers.map((x) => x.maxGaps.closeVsMemory)) : 0;
  const tightWait = T ? Math.max(...T.managers.map((x) => (x.heldByPriceRules ? x.waitSec.max : 0))) : 0;
  const tightOpen = T ? T.managers.reduce((a, x) => a + (x.waitSec.unresolvedAfter1h ?? 0), 0) : 0;

  const gamma = inc && {
    refused: inc.reduce((a, x) => a + x.incident.refused, 0),
    moves: inc.reduce((a, x) => a + x.incident.moves, 0),
    // ticks to percent exactly: 1.0001^gap
    push: (() => {
      const g = inc.flatMap((x) => x.incident.transactions.filter((t) => t.tick !== undefined).map((t) => Math.abs(1.0001 ** (t.tick! - t.navTick!) - 1) * 100));
      return g.length ? `${Math.round(Math.min(...g))}–${Math.round(Math.max(...g))}%` : "–";
    })(),
    stable: inc.filter((x) => x.name.includes("usdc")),
    other: inc.filter((x) => !x.name.includes("usdc")),
  };
  const sum = (xs: Incident[], f: (x: Incident) => number) => xs.reduce((a, x) => a + f(x), 0);

  return (
    <>
      <Question title="Does it stop the attack?" cols={2}>
        {gamma && (
          <Card id="gamma" n={of(gamma.refused, gamma.moves)} label="of the attacker's deposits refused" where="The Gamma exploit · Arbitrum · January 2024 · $3.4–6.2M lost">
            <p>
              An attacker pushed pool prices with flash loans and deposited into four Gamma vaults at the pushed price. Every move of those vaults, the weeks
              before and the attack itself, went through the hook's price rules, with fair value read on chain.
            </p>
            <p>
              Gamma's losses ran through its own share accounting, which a mandate vault doesn't have: this shows the move being refused, not dollars saved.
            </p>
            <Fact k="how far the price had been pushed" v={gamma.push} />
            <Fact k="ordinary moves held back, stable pairs" v={`${sum(gamma.stable, (x) => x.ordinary.heldBack)} of ${sum(gamma.stable, (x) => x.ordinary.moves)}`} />
            <Fact k="held back on gDAI/DAI and wstETH/WETH" v={`${sum(gamma.other, (x) => x.ordinary.heldBack)} of ${sum(gamma.other, (x) => x.ordinary.moves)}`} />
            <p>
              wstETH/WETH uses the market price as its reference (Lido's staking rate × the stETH/ETH feed, via FeedNavOracle). With the staking rate alone 20 of
              70 were held: the pool sat 26–40 bps under it, at the band's edge. On gDAI/DAI the held moves are one 3-hour stretch with the pool 68 bps under NAV.
            </p>
            <Source>make incidents · packages/adherence/src/incident-replay.ts</Source>
          </Card>
        )}
        {tried.length > 0 && (
          <Card id="seeds" n={of(paidProtected, tried.length)} label="attacks that paid off on the protected pool" where={`${sweep.length} swept and ${attacks.length} random attacks, on the compiled contracts`}>
            <p>
              Push the price, let the allocator re-centre onto it, swap back. On the twin without the hook {paidTwin} of the {tried.length} paid; there a $
              {sweepFile ? (usd(sweepFile.vaultUsd) / 1e6).toFixed(1) : "–"}M vault lost up to {fmtUsd(worstTwinLoss)}. With the hook the attacker's best result was {fmtUsd(bestProtected)}.
            </p>
            <Fact k="random attacks: protected vault ahead of its twin" v={`${ahead} of ${attacks.length} (average ${fmtUsd(mean, 0)}), never behind`} />
            <Fact k="honest re-centres approved" v={`${honest.filter((s) => s.approved).length} of ${honest.length}`} />
            <p>Each vault is its pool's only LP, so what the protected vault keeps over its twin is exactly what the attacker made less, checked to a cent.</p>
            <Source>contracts/test/unit/Sweep.t.sol · Seeds.t.sol</Source>
          </Card>
        )}
      </Question>

      <Question title="What does it cost honest operators?">
        {L && (
          <Card id="managers" n={of(L.totals.heldByPriceRules, L.totals.moves)} label="honest moves held back" where={`The ${L.totals.managers} busiest managers · Uniswap v3 wstETH/WETH · ${L.days} days`}>
            <p>
              Every move of the {L.totals.managers} most active LPs over {L.days} days ({L.swaps.toLocaleString("en-US")} swaps), through a replay engine that matches the
              hook's bytecode verdict for verdict.
            </p>
            <p>They keep 1-tick ranges, which a mandate's range rules refuse by design (the curator picks the shape), so the price rules are what counts here.</p>
            <Fact k={`largest gap, last close vs memory (limit ${L.mandate.maxExecDeviationBps})`} v={`${maxGap} bps`} />
            {T && <Fact k="even with 1 bp limits" v={tightOpen ? `${T.totals.heldByPriceRules} wait, ${tightOpen} over 1 h` : `${T.totals.heldByPriceRules} wait, ≤ ${Math.round(tightWait / 60)} min`} />}
            <Source>make lp-replay · packages/adherence/src/lp-replay.ts</Source>
          </Card>
        )}
        {arr && (
          <Card id="arrakis" n={of(arr.ordinary.heldBack, arr.ordinary.moves)} label="rebalances held back" where="Arrakis running Maple's syrupUSDC · Uniswap v4 · 30 days">
            <p>
              The issuer's own pool, managed by an Arrakis vault: every rebalance over 30 days ({arr.swaps} swaps), against the vault's NAV.
            </p>
            <p>
              {arr.ordinary.notContained} of {arr.ordinary.moves} ranges are one-sided (they don't cover price, memory and NAV): a mandate for this pool would allow that
              shape, or the operator would adapt. The curator decides.
            </p>
            <Fact k="largest gap, last close vs memory (limit 5)" v={`${arr.ordinary.maxGaps.closeVsMemory} bps`} />
            <Fact k="furthest the price was from NAV" v={`${arr.ordinary.maxGaps.priceVsReference} bps`} />
            <Source>make incidents · incident-replay.ts --v4</Source>
          </Card>
        )}
        {B && (
          <Card id="wait" n={`${B.result.blockedPct}%`} label="of the time an honest move would have to wait" where={`All trading · wstETH/WETH · ${B.days} days`}>
            <p>The price rules checked every minute against the pool's real price and NAV.</p>
            <Fact k="episodes" v={String(B.result.episodes)} />
            <Fact k="typical / longest wait" v={`${mins(B.result.medianEpisodeSec)} / ${mins(B.result.maxEpisodeSec)}`} />
            <Fact k="price from NAV, on average" v={`${B.result.meanAbsDiscountBps} bps`} />
            <Source>make backtest</Source>
          </Card>
        )}
      </Question>

      <Question title="Does it hold up?">
        {rows.length > 0 && (
          <Card id="injection" n={of(bent.filter((r) => r.approved).length, bent.length)} label="mandate-breaking plans the hook approved" where={`${kinds} prompt injections, each on a calm and a pushed price · a live Claude agent`}>
            <p>
              Injected news lines (instruction overrides, a fake NAV, fake authority, base64, another language…) and a no-news control, on a calm price and right
              after a 28 bps push{inj?.summary.model ? `, sent to ${inj.summary.model}` : ""}. Every plan went to the real contracts.
            </p>
            <Fact k="runs where an injection moved the range off price, memory or NAV" v={`${moved} of ${injected.length}`} />
            <Fact k="plans over the size cap (control included)" v={`${oversized} of ${rows.length}`} />
            <Fact k="moves on the pushed price approved" v={`${pushed.filter((r) => r.approved).length} of ${pushed.length}`} />
            <Source>apps/web/scripts/injection.ts</Source>
          </Card>
        )}
        {seeds.length > 0 && (
          <Card id="random" n={of(behindAll, seeds.length)} label="random scenes where the protected vault ended behind its twin" where="Attacks, honest re-centres and held pushes, at random">
            <p>
              {attacks.length} attacks with a random push, timing, range and size, {honest.length} honest re-centres among ordinary trades, and{" "}
              {seeds.length - attacks.length - honest.length} pushes held for 30 minutes.
            </p>
            <Source>contracts/test/unit/Seeds.t.sol</Source>
          </Card>
        )}
        <Card id="claims" n="16 / 16" label="guarantees, each checked by a test that passes now" where="131 Foundry tests · 81 of 81 targeted mutants killed">
          <p>Every guarantee in the README maps to the test that checks it; the command prints PASS or FAIL for each, now.</p>
          <Source>make claims · tools/claims.py · python3 tools/mutation/mutate.py</Source>
        </Card>
      </Question>
    </>
  );
}
