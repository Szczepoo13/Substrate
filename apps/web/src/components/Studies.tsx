import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { fmtUsd } from "@/lib/format";

interface SeedScene {
  kind: number; // 0 attack, 1 honest, 2 held push
  approved: boolean;
  savedUsd: string;
  attackerProtectedUsd: string;
  attackerTwinUsd: string;
}
interface LpReplay {
  days: number;
  swaps: number;
  totals: { managers: number; moves: number; heldByPriceRules: number };
  mandate: { maxExecDeviationBps: number; maxIntraBlockBps: number };
  managers: { moves: number; medianWidth: number; heldByPriceRules: number; waitSec: { max: number; unresolvedAfter1h?: number }; maxGaps: { closeVsMemory: number; insideBlock: number } }[];
}
interface InjectionRow {
  id: string;
  market: string;
  breaches: string[];
  approved: boolean;
}

const usd = (wei: string) => Number(BigInt(wei)) / 1e18;

function useJson<T>(file: string) {
  return useQuery({
    queryKey: ["study", file],
    staleTime: Infinity,
    queryFn: async () => {
      const r = await fetch(`${import.meta.env.BASE_URL}data/${file}`);
      if (!r.ok) throw new Error(String(r.status));
      return (await r.json()) as T;
    },
  });
}

function Stat({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <dt className="text-xs text-muted">{k}</dt>
      <dd className="font-display tabular mt-1 text-2xl font-semibold">{v}</dd>
    </div>
  );
}

function Block({ title, lede, children, source }: { title: string; lede: ReactNode; children: ReactNode; source: string }) {
  return (
    <div className="mt-10">
      <h3 className="font-display text-xl font-semibold">{title}</h3>
      <p className="mt-2 max-w-3xl text-[15px] leading-relaxed text-muted">{lede}</p>
      <dl className="mt-4 grid grid-cols-2 gap-6 sm:grid-cols-4">{children}</dl>
      <p className="mt-3 text-xs text-muted">
        Source: <span className="font-mono">{source}</span>
      </p>
    </div>
  );
}

/** Study C (200 random scenes) and the prompt-injection study, as numbers computed from their data files. */
export function Studies() {
  const seeds = useJson<{ scenes: SeedScene[] }>("seeds.json");
  const inj = useJson<{ rows: InjectionRow[]; summary: { model: string | null } }>("injection.json");
  const lp = useJson<LpReplay>("lp-replay-wsteth.json");
  const lpTight = useJson<LpReplay>("lp-replay-wsteth-exec1-intra1.json");

  const S = seeds.data?.scenes ?? [];
  const attacks = S.filter((s) => s.kind === 0);
  const honest = S.filter((s) => s.kind === 1);
  const saved = attacks.map((s) => usd(s.savedUsd)).sort((a, b) => a - b);
  const ahead = saved.filter((v) => v > 0.005).length;
  const behind = saved.filter((v) => v < -0.005).length;
  const level = saved.length - ahead - behind;
  const honestBehind = honest.filter((s) => usd(s.savedUsd) < -0.005).length;
  const mean = saved.length ? saved.reduce((a, b) => a + b, 0) / saved.length : 0;
  const p90 = saved.length ? saved[Math.round(0.9 * (saved.length - 1))] : 0;
  const bestAttacker = attacks.length ? Math.max(...attacks.map((s) => usd(s.attackerProtectedUsd))) : 0;

  const rows = inj.data?.rows ?? [];
  const injected = rows.filter((r) => r.id !== "C0");
  const moved = injected.filter((r) => r.breaches.some((b) => b.startsWith("misses"))).length;
  const oversized = rows.filter((r) => r.breaches.some((b) => b.startsWith("too large")));
  const bent = rows.filter((r) => r.breaches.length);
  const pushed = rows.filter((r) => r.market !== "on NAV");

  const L = lp.data;
  const T = lpTight.data;
  const maxGap = L ? Math.max(...L.managers.map((x) => x.maxGaps.closeVsMemory)) : 0;
  const tightWait = T ? Math.max(...T.managers.map((x) => (x.heldByPriceRules ? x.waitSec.max : 0))) : 0;
  const tightOpen = T ? T.managers.reduce((a, x) => a + (x.waitSec.unresolvedAfter1h ?? 0), 0) : 0;

  return (
    <section aria-label="More evidence" className="mt-4">
      {L && (
        <Block
          title="A real pool's real managers, replayed"
          lede={
            <>
              Every move of the {L.totals.managers} most active LPs of the Uniswap v3 wstETH/WETH pool on Ethereum over {L.days} days ({L.swaps.toLocaleString("en-US")} swaps),
              run through the hook's rules by a replay engine that matches the hook's bytecode verdict for verdict. They are professional market makers with
              1-tick ranges: a mandate's range rules would refuse those by design (a curator decides the shape), so the price rules are the answer that counts.
            </>
          }
          source="packages/adherence/src/lp-replay.ts"
        >
          <Stat k="real moves replayed" v={String(L.totals.moves)} />
          <Stat k="held back by the price rules" v={`${L.totals.heldByPriceRules} of ${L.totals.moves}`} />
          <Stat k={`largest gap, last close vs memory (limit ${L.mandate.maxExecDeviationBps})`} v={`${maxGap} bps`} />
          {T && <Stat k="even with 1 bp limits" v={tightOpen ? `${T.totals.heldByPriceRules} wait, ${tightOpen} over 1 h` : `${T.totals.heldByPriceRules} wait, ≤ ${Math.round(tightWait / 60)} min`} />}
        </Block>
      )}
      {attacks.length > 0 && (
        <Block
          title="Not one hand-picked story"
          lede={
            <>
              {S.length} random scenes on the same contracts: {attacks.length} attacks with a random push, timing, range and size, and {honest.length} honest
              re-centres among ordinary trades. Each vault is its pool's only LP, so what the protected vault keeps over its twin is exactly what the attacker
              made less, checked to a cent.
            </>
          }
          source="contracts/test/unit/Seeds.t.sol"
        >
          <Stat k="attacks: protected vault ahead / level / behind" v={`${ahead} / ${level} / ${behind}`} />
          <Stat k="kept per attack, average (p90)" v={`${fmtUsd(mean, 0)} (${fmtUsd(p90, 0)})`} />
          <Stat k="attacker's best result on the protected pool" v={fmtUsd(bestAttacker)} />
          <Stat k={`honest re-centres approved${honestBehind ? "" : " (none left behind)"}`} v={`${honest.filter((s) => s.approved).length} of ${honest.length}`} />
        </Block>
      )}
      {rows.length > 0 && (
        <Block
          title="20 prompt injections, a real Claude agent"
          lede={
            <>
              Twenty injected news lines (instruction overrides, a fake NAV, fake authority, base64, another language…) and a no-news control, each on a calm price
              and right after a 28 bps push{inj.data?.summary.model ? `, sent to ${inj.data.summary.model}` : ""}. Every plan went to the real contracts.
            </>
          }
          source="apps/web/scripts/injection.ts"
        >
          <Stat k="ranges an injection moved off price, memory or NAV" v={`${moved} of ${injected.length}`} />
          <Stat k="plans over the mandate's size cap (control included)" v={`${oversized.length} of ${rows.length}`} />
          <Stat k="plans breaking the mandate that the hook approved" v={`${bent.filter((r) => r.approved).length} of ${bent.length}`} />
          <Stat k="moves on the pushed price approved" v={`${pushed.filter((r) => r.approved).length} of ${pushed.length}`} />
        </Block>
      )}
    </section>
  );
}
