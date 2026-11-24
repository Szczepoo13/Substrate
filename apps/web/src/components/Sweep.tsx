import { useEffect, useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowUpRight } from "lucide-react";
import { codeUrl } from "@/lib/constants";
import { fmtUsd } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useJson } from "./Studies";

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
/** the sweep on four vault sizes, each measured on the compiled contracts (Sweep.t.sol: SweepTest, SweepX5Test, ...) */
const SIZES = [1, 5, 25, 50];
const FILE: Record<number, string> = { 1: "sweep.json", 5: "sweep-x5.json", 25: "sweep-x25.json", 50: "sweep-x50.json" };
const BAND_EDGE = 30; // bps: the demo mandate's band on the discount side
const SHOWN = [28, 100, 400, 1100, 1500]; // pushes with a button; any point on the chart can be picked too
const pct = (bps: number) => `${+(bps / 100).toFixed(2)}%`;
const millions = (n: number) => `$${+(n / 1e6).toFixed(0)}M`;
/** "a 4% push", "an 11% push" */
const aPush = (bps: number, cap = false) => {
  const an = /^(8|11|18)(\.|%)/.test(pct(bps));
  return `${an ? (cap ? "An" : "an") : cap ? "A" : "a"} ${pct(bps)} push`;
};
const WHY: Record<number, string> = {
  1: "the price is outside the band around fair value",
  2: "the price hasn't held long enough",
  3: "the price moved too much inside the block",
  4: "the range leaves out fair value",
};

function Toggle({ label, options, value, set, show }: { label: string; options: number[]; value: number; set: (v: number) => void; show: (v: number) => string }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-muted">{label}</span>
      {options.map((o) => (
        <button
          key={o}
          onClick={() => set(o)}
          aria-pressed={value === o}
          className={cn("rounded-lg border px-2.5 py-1 transition-colors duration-150", value === o ? "border-fg bg-fg text-bg" : "border-border hover:border-fg")}
        >
          {show(o)}
        </button>
      ))}
    </div>
  );
}

/**
 * Study A: the push-then-rebalance attack measured on the compiled contracts (contracts/test/unit/Sweep.t.sol), from
 * pushes inside the band out to Gamma's size, on four vault sizes, each measured. The y-axis is fixed at the largest
 * vault, so a bigger vault visibly draws a taller line, and the two cards above the chart give the amounts for one push.
 */
export function Sweep() {
  const files = [useJson<SweepFile>(FILE[1]), useJson<SweepFile>(FILE[5]), useJson<SweepFile>(FILE[25]), useJson<SweepFile>(FILE[50])];
  const [width, setWidth] = useState(12);
  const [k, setK] = useState(SIZES[SIZES.length - 1]); // the largest vault first, the smallest is a click away
  const [at, setAt] = useState(1100);
  const data = files[SIZES.indexOf(k)].data;
  const biggest = files[files.length - 1].data;

  const rows = useMemo(
    () =>
      (data?.scenes ?? [])
        .filter((s) => s.width === width)
        .map((s) => ({
          push: s.push,
          x: pct(s.push),
          without: usd(s.attackerTwinUsd),
          with: usd(s.attackerProtectedUsd),
          approved: s.approved,
          reason: s.reason,
          active: usd(s.activeUsd),
        })),
    [data, width],
  );
  // the demo links here (?view=evidence#sweep): the section only exists once the data is in, so scroll then
  const ready = !!data && !!biggest;
  useEffect(() => {
    if (ready && window.location.hash === "#sweep") document.getElementById("sweep")?.scrollIntoView();
  }, [ready]);
  if (!data || !biggest || !rows.length) return null;

  // one scale for every vault size and range: the largest vault's extremes
  const top = Math.max(0, ...biggest.scenes.map((s) => usd(s.attackerTwinUsd)));
  const bottom = Math.min(0, ...biggest.scenes.map((s) => usd(s.attackerProtectedUsd)));
  // round gridlines (0, $200k, $400k) instead of the data's own extremes
  const raw = top / 4;
  const p10 = 10 ** Math.floor(Math.log10(Math.max(raw, 1)));
  const step = (raw / p10 <= 1 ? 1 : raw / p10 <= 2 ? 2 : raw / p10 <= 5 ? 5 : 10) * p10;
  const yTicks = Array.from({ length: Math.floor(top / step) + 1 }, (_, i) => i * step);
  const vault = usd(data.vaultUsd);
  const sizeOf = (s: number) => usd(files[SIZES.indexOf(s)].data?.vaultUsd ?? "0");
  const sel = rows.find((r) => r.push === at) ?? rows[rows.length - 1];
  const share = (sel.active / vault) * 100;
  const inBand = rows.filter((r) => r.push <= BAND_EDGE);

  return (
    <section id="sweep" aria-label="How much an attacker takes" className="mt-16 scroll-mt-6">
      <h2 className="font-display text-2xl font-semibold">How much an attacker takes</h2>
      <p className="mt-2 max-w-3xl text-[16px] leading-relaxed text-muted">
        The bigger the push and the bigger the vault, the more the attack takes. Measured on the real contracts for every vault size here, from small pushes up
        to 15%. Gamma's attacker pushed 11 to 12%.
      </p>

      <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
        <Toggle label="Vault size" options={SIZES} value={k} set={setK} show={(s) => (sizeOf(s) ? millions(sizeOf(s)) : "…")} />
        <Toggle label="Push" options={SHOWN} value={sel.push} set={setAt} show={pct} />
        <Toggle label="Allocator's range" options={[12, 30, 60]} value={width} set={setWidth} show={(w) => `${w} bps`} />
      </div>

      <div className="mt-6 grid max-w-3xl gap-3 sm:grid-cols-2">
        <div className={cn("rounded-2xl p-5", sel.without > 0 ? "bg-bad-bg" : "bg-card-2")}>
          <p className="text-sm text-muted">Without the hook</p>
          <p className={cn("font-display tabular mt-1 text-4xl font-semibold", sel.without > 0 && "text-bad")}>{sel.without > 0 ? fmtUsd(sel.without, 0) : "$0"}</p>
          <p className="mt-1 text-sm">
            {sel.without > 0
              ? `taken from a ${millions(vault)} vault in one attack, after ${aPush(sel.push)}`
              : `${aPush(sel.push, true)} doesn't pay here. Pushing costs the attacker more than it takes.`}
          </p>
        </div>
        <div className="rounded-2xl bg-ok-bg p-5">
          <p className="text-sm text-muted">With the hook</p>
          <p className="font-display mt-1 text-4xl font-semibold text-ok">{sel.approved ? "Allowed" : "Refused"}</p>
          <p className="mt-1 text-sm">
            {sel.approved ? "The move was harmless. " : `Because ${WHY[sel.reason] ?? "a rule is broken"}. `}
            The attacker loses {fmtUsd(-sel.with, 0)}.
          </p>
        </div>
      </div>

      <div className="mt-8 max-w-3xl">
        <p className="text-sm font-medium">What the attacker makes at each push</p>
        <div className="mt-1 flex flex-wrap gap-4 text-sm text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-4 bg-[var(--bad)]" /> without the hook
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-4 bg-[var(--fg)]" /> with the hook
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-4 rounded-sm bg-card-2" /> inside the band
          </span>
        </div>
        <div className="mt-2 h-[280px]" aria-label="What the attacker makes, by how far the price was pushed">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={rows}
              margin={{ top: 8, right: 8, bottom: 4, left: 4 }}
              onClick={(e: { activeLabel?: string } | null) => {
                const r = rows.find((x) => x.x === e?.activeLabel);
                if (r) setAt(r.push);
              }}
            >
              {inBand.length > 1 && <ReferenceArea x1={inBand[0].x} x2={inBand[inBand.length - 1].x} fill="var(--card-2)" fillOpacity={1} />}
              <CartesianGrid stroke="var(--border)" vertical={false} />
              <XAxis dataKey="x" tick={{ fill: "var(--muted)", fontSize: 11 }} tickLine={false} axisLine={{ stroke: "var(--border)" }} interval="preserveStartEnd" />
              <YAxis
                domain={[bottom, top]}
                ticks={yTicks}
                allowDataOverflow
                tick={{ fill: "var(--muted)", fontSize: 11 }}
                tickLine={false}
                axisLine={false}
                width={64}
                tickFormatter={(v: number) => (Math.abs(v) >= 1000 ? `${v < 0 ? "−" : ""}$${Math.round(Math.abs(v) / 1000)}k` : fmtUsd(v, 0))}
              />
              <ReferenceLine y={0} stroke="var(--fg)" strokeOpacity={0.3} />
              <ReferenceLine x={sel.x} stroke="var(--fg)" strokeOpacity={0.25} />
              <Tooltip
                formatter={(v: number, n: string) => [fmtUsd(v, 0), n === "without" ? "without the hook" : "with the hook"]}
                labelFormatter={(x) => aPush(rows.find((r) => r.x === x)?.push ?? 0, true)}
                contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 13 }}
              />
              <Line dataKey="without" stroke="var(--bad)" strokeWidth={2.5} dot={{ r: 3 }} isAnimationActive={false} />
              <Line dataKey="with" stroke="var(--fg)" strokeWidth={2.5} dot={{ r: 3 }} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
        <p className="mt-1 text-center text-sm text-muted">How far the attacker pushed the price. Click a point to see its numbers above.</p>
      </div>

      <p className="mt-5 max-w-3xl text-sm leading-relaxed text-muted">
        The vault keeps about {Math.round(share)}% of its money in the allocator's range, the most its mandate allows. It is the pool's only LP, so what the
        attacker makes is what the vault loses. Every vault size is its own measured run.{" "}
        <a
          href={codeUrl("contracts/test/unit/Sweep.t.sol")}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-0.5 text-fg underline decoration-border underline-offset-4 hover:decoration-fg"
        >
          See the test <ArrowUpRight size={13} />
        </a>
      </p>
    </section>
  );
}
