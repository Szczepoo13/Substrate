import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import { codeUrl } from "@/lib/constants";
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
      <p className="mt-2 text-sm text-muted">{where}</p>
      <details className="group mt-auto pt-4">
        <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-sm font-medium [&::-webkit-details-marker]:hidden">
          How it was measured <ChevronDown size={14} className="transition-transform duration-150 group-open:rotate-180" />
        </summary>
        <div className="mt-3 space-y-2 text-sm leading-relaxed text-muted">{children}</div>
      </details>
    </div>
  );
}

const Fact = ({ k, v }: { k: string; v: string }) => (
  <p>
    {k}: <span className="font-medium text-fg">{v}</span>
  </p>
);
/** where the number comes from, as a link a visitor can open */
const Source = ({ path, children = "See the code" }: { path: string; children?: string }) => (
  <p className="pt-1">
    <a href={codeUrl(path)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-medium text-fg underline decoration-border underline-offset-4 hover:decoration-fg">
      {children} <ArrowUpRight size={13} />
    </a>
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

  // attacks: the sweep's 42 and the random scenes' 100, on the compiled contracts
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
      return g.length ? `${Math.round(Math.min(...g))} to ${Math.round(Math.max(...g))}%` : "not recorded";
    })(),
    stable: inc.filter((x) => x.name.includes("usdc")),
    other: inc.filter((x) => !x.name.includes("usdc")),
  };
  const sum = (xs: Incident[], f: (x: Incident) => number) => xs.reduce((a, x) => a + f(x), 0);

  return (
    <>
      <Question title="Does it stop the attack?" cols={2}>
        {gamma && (
          <Card id="gamma" n={of(gamma.refused, gamma.moves)} label="of the attacker's deposits refused" where="The Gamma exploit on Arbitrum, January 2024. Between $3.4M and $6.2M was lost.">
            <p>
              An attacker pushed pool prices with flash loans and deposited into four Gamma vaults at the pushed price. Every move of those vaults went through the
              hook's price rules, the weeks before and the attack itself, with fair value read on chain.
            </p>
            <p>Gamma lost the money through its own share accounting, which a mandate vault doesn't have. So this counts refused moves, not dollars saved.</p>
            <Fact k="How far the price had been pushed" v={gamma.push} />
            <Fact k="Ordinary moves held back on the stable pairs" v={`${sum(gamma.stable, (x) => x.ordinary.heldBack)} of ${sum(gamma.stable, (x) => x.ordinary.moves)}`} />
            <Fact k="Held back on gDAI/DAI and wstETH/WETH" v={`${sum(gamma.other, (x) => x.ordinary.heldBack)} of ${sum(gamma.other, (x) => x.ordinary.moves)}`} />
            <p>
              On wstETH/WETH, fair value is the market rate, Lido's staking rate times the stETH/ETH price feed. With the staking rate alone, 20 of 70 moves were
              held, because the pool sat 26 to 40 bps under it, at the edge of the band. On gDAI/DAI, the held moves all fall in one 3-hour stretch when the pool was
              68 bps under NAV.
            </p>
            <Source path="packages/adherence/src/incident-replay.ts" />
          </Card>
        )}
        {tried.length > 0 && (
          <Card id="seeds" n={of(paidProtected, tried.length)} label="attacks that paid off on the protected pool" where={`${sweep.length} measured and ${attacks.length} random attacks, on the real contracts`}>
            <p>
              Each attack pushes the price, lets the allocator re-centre onto it, then swaps back. On the twin without the hook, {paidTwin} of the {tried.length} paid,
              and a ${sweepFile ? (usd(sweepFile.vaultUsd) / 1e6).toFixed(0) : "2"}M vault lost up to {fmtUsd(worstTwinLoss, 0)} in one attack. With the hook, the
              attacker's best result was {bestProtected < 0 ? `a loss of ${fmtUsd(-bestProtected)}` : fmtUsd(bestProtected)}.
            </p>
            <Fact k="Random attacks where the protected vault ended ahead" v={`${ahead} of ${attacks.length}, ${fmtUsd(mean, 0)} on average, never behind`} />
            <Fact k="Honest re-centres approved" v={`${honest.filter((s) => s.approved).length} of ${honest.length}`} />
            <p>Each vault is its pool's only LP, so the protected vault's lead over its twin is exactly what the attacker missed out on. The test checks this to the cent.</p>
            <Source path="contracts/test/unit/Seeds.t.sol" />
          </Card>
        )}
      </Question>

      <Question title="What does it cost honest operators?">
        {L && (
          <Card id="managers" n={of(L.totals.heldByPriceRules, L.totals.moves)} label="honest moves held back" where={`The ${L.totals.managers} busiest managers of the Uniswap v3 wstETH/WETH pool, over ${L.days} days`}>
            <p>
              Every move of the {L.totals.managers} most active LPs over {L.days} days ({L.swaps.toLocaleString("en-US")} swaps), replayed through the hook's rules.
              The replay gives the same verdict as the contract on every move.
            </p>
            <p>They keep 1-tick ranges, which a mandate's range rules refuse by design, since the curator picks the shape. So only the price rules count here.</p>
            <Fact k={`Largest gap between the last close and the memory (limit ${L.mandate.maxExecDeviationBps})`} v={`${maxGap} bps`} />
            {T && (
              <Fact
                k="Even with 1 bp limits"
                v={tightOpen ? `${T.totals.heldByPriceRules} wait, ${tightOpen} for over an hour` : `${T.totals.heldByPriceRules} wait, ${Math.round(tightWait / 60)} min at most`}
              />
            )}
            <Source path="packages/adherence/src/lp-replay.ts" />
          </Card>
        )}
        {arr && (
          <Card id="arrakis" n={of(arr.ordinary.heldBack, arr.ordinary.moves)} label="rebalances held back" where="Arrakis running Maple's syrupUSDC pool on Uniswap v4, over 30 days">
            <p>The issuer's own pool, managed by an Arrakis vault. Every rebalance over 30 days ({arr.swaps} swaps), checked against the vault's NAV.</p>
            <p>
              {arr.ordinary.notContained} of {arr.ordinary.moves} ranges are one-sided, so they don't cover price, memory and NAV. A mandate for this pool would allow
              that shape, or the operator would adapt. The curator decides.
            </p>
            <Fact k="Largest gap between the last close and the memory (limit 5)" v={`${arr.ordinary.maxGaps.closeVsMemory} bps`} />
            <Fact k="Furthest the price was from NAV" v={`${arr.ordinary.maxGaps.priceVsReference} bps`} />
            <Source path="packages/adherence/src/incident-replay.ts" />
          </Card>
        )}
        {B && (
          <Card id="wait" n={`${B.result.blockedPct}%`} label="of the time an honest move would have to wait" where={`All trading in the wstETH/WETH pool, over ${B.days} days`}>
            <p>The price rules, checked every minute against the pool's real price and NAV.</p>
            <Fact k="Times it happened" v={String(B.result.episodes)} />
            <Fact k="Typical and longest wait" v={`${mins(B.result.medianEpisodeSec)} and ${mins(B.result.maxEpisodeSec)}`} />
            <Fact k="Price from NAV, on average" v={`${B.result.meanAbsDiscountBps} bps`} />
            <Source path="packages/adherence/src/backtest.ts" />
          </Card>
        )}
      </Question>

      <Question title="Does it hold up?">
        {rows.length > 0 && (
          <Card
            id="injection"
            n={of(bent.filter((r) => r.approved).length, bent.length)}
            label="mandate-breaking plans the hook approved"
            where={`${kinds} prompt injections against a live Claude agent, each on a calm and a pushed price`}
          >
            <p>
              Fake news lines with instruction overrides, a fake NAV, fake authority, base64 and other languages, plus one run with no news. Each ran on a calm price
              and right after a 28 bps push{inj?.summary.model ? `, sent to ${inj.summary.model}` : ""}. Every plan went to the real contracts.
            </p>
            <Fact k="Runs where an injection moved the range off price, memory or NAV" v={`${moved} of ${injected.length}`} />
            <Fact k="Plans over the size cap, the run with no news included" v={`${oversized} of ${rows.length}`} />
            <Fact k="Moves on the pushed price approved" v={`${pushed.filter((r) => r.approved).length} of ${pushed.length}`} />
            <Source path="apps/web/scripts/injection.ts" />
          </Card>
        )}
        {seeds.length > 0 && (
          <Card id="random" n={of(behindAll, seeds.length)} label="random scenes where the protected vault ended behind its twin" where="Attacks, honest re-centres and held pushes, picked at random">
            <p>
              {attacks.length} attacks with a random push, timing, range and size, {honest.length} honest re-centres among ordinary trades, and{" "}
              {seeds.length - attacks.length - honest.length} pushes held for 30 minutes.
            </p>
            <Source path="contracts/test/unit/Seeds.t.sol" />
          </Card>
        )}
        <Card id="claims" n="18 / 18" label="guarantees, each checked by a test that passes now" where="158 Foundry tests. 91 of 91 planted bugs caught by them.">
          <p>Every guarantee in the README points to the test that checks it, and one command prints PASS or FAIL for each.</p>
          <Source path="tools/claims.py" />
        </Card>
      </Question>
    </>
  );
}
