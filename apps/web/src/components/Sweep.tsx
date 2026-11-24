import { useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fmtUsd } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useJson } from "./Studies";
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

const usd = (wei: string) => Number(BigInt(wei)) / 1e18;
const SIZES = [1, 5, 25, 50]; // multiples of the measured vault (exact under v3 math: everything scales with liquidity)

/**
 * Study A on the dashboard: the push-then-rebalance attack swept over push size and range width on the real contracts
 * (contracts/test/unit/Sweep.t.sol): what the attacker makes, with and without the hook. One chart: each vault is its
 * pool's only LP, so the vault's loss is the attacker's gain and a second chart would mirror this one.
 */
export function Sweep() {
  const q = useJson<SweepFile>("sweep.json");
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
  const firstPay = rows.filter((r) => r.attackerTwin > 0).map((r) => r.push).sort((a, b) => a - b)[0];

  return (
    <section id="sweep" aria-label="The attack, swept" className="mt-16 scroll-mt-6">
      <h2 className="font-display text-2xl font-semibold">The attack, as a chart</h2>
      <p className="mt-2 max-w-3xl text-[15px] leading-relaxed text-muted">
        What the attacker makes for each push size (in <Term k="bps">bps</Term>), on the compiled contracts.{" "}
        {firstPay ? `Without the hook, with a ${width} bps range, it pays from a ${firstPay} bps push; with it, never.` : `With a ${width} bps range it doesn't pay on either pool.`}
      </p>
      <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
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
      <div className="mt-5 max-w-3xl">
        <Chart
          title="What the attacker makes"
          rows={rows}
          lines={[
            { key: "attackerTwin", name: "without the hook", color: "var(--bad)" },
            { key: "attackerProtected", name: "with the hook", color: "var(--fg)" },
          ]}
        />
      </div>
      <p className="mt-4 max-w-3xl text-xs leading-relaxed text-muted">
        Vault ≈ {fmtUsd(vault, 0)}, the allocator's range at the mandate's cap (1/12 of the base), 1 bp pool fee, every fee counted. Each vault is its pool's only
        LP, so what the attacker makes is exactly what the vault loses: without the hook, up to {fmtUsd(worst?.twinLoss ?? 0)} here; with it, the attacker's best is{" "}
        {fmtUsd(maxAttacker)}. Source: <span className="font-mono">contracts/test/unit/Sweep.t.sol</span>, which asserts both.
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
