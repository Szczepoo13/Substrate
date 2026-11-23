import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fmtUsd } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Term } from "./Term";

interface Scene {
  push: number;
  width: number;
  approved: boolean;
  reason: number;
  protectedUsd: string;
  twinUsd: string;
  attackerProtectedUsd: string;
  attackerTwinUsd: string;
  activeUsd: string;
}
interface SweepFile {
  vaultUsd: string;
  scenes: Scene[];
}

interface Backtest {
  days: number;
  source: string;
  result: { blockedPct: number; episodes: number; medianEpisodeSec: number; maxEpisodeSec: number; meanAbsDiscountBps: number; samples: number };
}

const mins = (s: number) => (s < 60 ? `${s} s` : `${Math.round(s / 60)} min`);

const usd = (wei: string) => Number(BigInt(wei)) / 1e18;
const SIZES = [1, 5, 25, 50]; // multiples of the measured vault (exact under v3 math: everything scales with liquidity)

/**
 * Study A on the dashboard: the push-then-rebalance attack swept over push size and range width on the real contracts
 * (contracts/test/unit/Sweep.t.sol). What the attack takes from the allocator's vault, and what the attacker makes,
 * with and without the hook.
 */
export function Sweep() {
  const q = useQuery({
    queryKey: ["sweep"],
    staleTime: Infinity,
    queryFn: async () => {
      const r = await fetch(`${import.meta.env.BASE_URL}data/sweep.json`);
      if (!r.ok) throw new Error(String(r.status));
      return (await r.json()) as SweepFile;
    },
  });
  const real = useQuery({
    queryKey: ["backtest-wsteth"],
    staleTime: Infinity,
    queryFn: async () => {
      const r = await fetch(`${import.meta.env.BASE_URL}data/backtest-wsteth.json`);
      if (!r.ok) throw new Error(String(r.status));
      return (await r.json()) as Backtest;
    },
  });
  const [width, setWidth] = useState(12);
  const [k, setK] = useState(1);

  const rows = useMemo(
    () =>
      (q.data?.scenes ?? [])
        .filter((s) => s.width === width)
        .map((s) => ({
          push: s.push,
          twinLoss: -usd(s.twinUsd) * k,
          protectedLoss: -usd(s.protectedUsd) * k,
          attackerTwin: usd(s.attackerTwinUsd) * k,
          attackerProtected: usd(s.attackerProtectedUsd) * k,
          refused: !s.approved,
        })),
    [q.data, width, k],
  );
  if (!q.data) return null;
  const vault = usd(q.data.vaultUsd) * k;
  const worst = rows.reduce((m, r) => (r.twinLoss > m.twinLoss ? r : m), rows[0]);
  const maxAttacker = Math.max(...rows.map((r) => r.attackerProtected));

  return (
    <section id="sweep" aria-label="The attack, swept" className="mt-14 scroll-mt-6">
      <h2 className="font-display text-3xl font-semibold">Does the attack pay?</h2>
      <p className="mt-3 max-w-3xl text-[16px] leading-relaxed text-muted">
        The same attack, tried with every push size from 5 to 60 <Term k="bps">bps</Term> on the compiled contracts: push the price, let the allocator
        re-centre on it next block, swap back to NAV through the new range.
      </p>
      <ul className="mt-4 grid max-w-3xl gap-2 text-[15px] sm:grid-cols-2">
        <li className="rounded-2xl bg-card-2 p-4">
          <span className="text-muted">With the hook,</span> the attacker <span className="font-medium">loses money every time</span>
          <span className="text-muted"> (at best {fmtUsd(maxAttacker)}).</span>
        </li>
        <li className="rounded-2xl bg-card-2 p-4">
          <span className="text-muted">Without it,</span> a {width} bps range re-centred after a {worst?.push} bps push costs the vault{" "}
          <span className="font-medium text-bad">{fmtUsd(worst?.twinLoss ?? 0)}</span>.
        </li>
      </ul>

      <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
        <div className="flex items-center gap-2">
          <span className="text-muted">Allocator's range</span>
          {[12, 30, 60].map((w) => (
            <button
              key={w}
              onClick={() => setWidth(w)}
              className={cn("rounded-lg border px-2.5 py-1 transition-colors duration-150", width === w ? "border-fg bg-fg text-bg" : "border-border hover:border-fg")}
            >
              {w} bps
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-muted">Vault size</span>
          {SIZES.map((s) => (
            <button
              key={s}
              onClick={() => setK(s)}
              className={cn("rounded-lg border px-2.5 py-1 transition-colors duration-150", k === s ? "border-fg bg-fg text-bg" : "border-border hover:border-fg")}
            >
              ${((usd(q.data.vaultUsd) * s) / 1e6).toFixed(0)}M
            </button>
          ))}
          <span className="font-mono text-[11px] text-muted">{k === 1 ? "measured" : `scaled ×${k}`}</span>
        </div>
      </div>

      <div className="mt-6 grid gap-8 lg:grid-cols-2">
        <Chart
          title="What the attack takes from the allocator's vault"
          rows={rows}
          lines={[
            { key: "twinLoss", name: "without the hook", color: "var(--bad)" },
            { key: "protectedLoss", name: "with the hook", color: "var(--fg)" },
          ]}
        />
        <Chart
          title="What the attacker makes"
          rows={rows}
          lines={[
            { key: "attackerTwin", name: "without the hook", color: "var(--bad)" },
            { key: "attackerProtected", name: "with the hook", color: "var(--fg)" },
          ]}
        />
      </div>
      {real.data && (
        <div className="mt-10">
          <h3 className="font-display text-xl font-semibold">Does it get in the way of honest managers?</h3>
          <p className="mt-2 max-w-3xl text-[15px] leading-relaxed text-muted">
            {real.data.result.blockedPct < 1 ? "Almost never. " : ""}The hook's price rules, replayed over {real.data.days} days of a real Uniswap pool (wstETH/WETH on Ethereum, measured):
          </p>
          <dl className="mt-4 grid grid-cols-2 gap-6 sm:grid-cols-4">
            {[
              ["an honest move held back", `${real.data.result.blockedPct}% of the time`],
              ["episodes", String(real.data.result.episodes)],
              ["typical / longest wait", `${mins(real.data.result.medianEpisodeSec)} / ${mins(real.data.result.maxEpisodeSec)}`],
              ["price from NAV, on average", `${real.data.result.meanAbsDiscountBps} bps`],
            ].map(([k, v]) => (
              <div key={k}>
                <dt className="text-xs text-muted">{k}</dt>
                <dd className="font-display tabular mt-1 text-2xl font-semibold">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      <p className="mt-6 max-w-3xl text-xs leading-relaxed text-muted">
        Vault ≈ {fmtUsd(vault, 0)}, the allocator's range sized at the mandate's cap (1/12 of the base), 1 bp pool fee; values at NAV with every fee counted.
        Each vault is its pool's only LP, so what the twin loses is exactly what the attacker makes. Source:{" "}
        <span className="font-mono">contracts/test/unit/Sweep.t.sol</span>, which also asserts that the attacker never profits on the protected pool and that
        the protected vault never ends behind its twin.
      </p>
    </section>
  );
}

function Chart({ title, rows, lines }: { title: string; rows: Record<string, number | boolean>[]; lines: { key: string; name: string; color: string }[] }) {
  return (
    <div>
      <p className="text-sm font-medium">{title}</p>
      <div className="mt-1 flex gap-4 text-xs text-muted">
        {lines.map((l) => (
          <span key={l.key} className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-4" style={{ background: l.color }} />
            {l.name}
          </span>
        ))}
      </div>
      <div className="mt-2 h-[240px]" aria-label={`${title}, by how far the price was pushed`}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ top: 8, right: 8, bottom: 4, left: 4 }}>
            <CartesianGrid stroke="var(--border)" vertical={false} />
            <XAxis dataKey="push" tick={{ fill: "var(--muted)", fontSize: 11 }} tickLine={false} axisLine={{ stroke: "var(--border)" }} unit=" bps" />
            <YAxis tick={{ fill: "var(--muted)", fontSize: 11 }} tickLine={false} axisLine={false} width={64} tickFormatter={(v: number) => fmtUsd(v, 0)} />
            <ReferenceLine y={0} stroke="var(--fg)" strokeOpacity={0.3} />
            <ReferenceLine x={30} stroke="var(--muted)" strokeDasharray="3 3" label={{ value: "band edge", fill: "var(--muted)", fontSize: 10, position: "insideTopRight" }} />
            <Tooltip
              formatter={(v: number, n: string) => [fmtUsd(v), lines.find((l) => l.key === n)?.name ?? n]}
              labelFormatter={(p) => `push ${p} bps`}
              contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 }}
            />
            {lines.map((l) => (
              <Line key={l.key} dataKey={l.key} stroke={l.color} strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-1 text-center text-xs text-muted">how far the attacker pushed the price</p>
    </div>
  );
}
