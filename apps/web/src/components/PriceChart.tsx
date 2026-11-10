import { useMemo, useState } from "react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { Mode } from "@adh/types.ts";
import { Card, CardContent, CardHeader } from "./ui/card";
import { cn } from "@/lib/utils";
import { type Model, tagOf } from "@/lib/view";

interface Row {
  step: number;
  tick?: number;
  ema?: number;
  prevClose?: number;
  nav?: number;
  band?: [number, number];
  ok?: number;
  bad?: number;
  label?: string;
}

export function PriceChart({ model, idx }: { model: Model; idx: number }) {
  const [mode, setMode] = useState<Mode>("ENFORCE");
  const frames = model.rec.frames;
  const nav0 = frames[0]?.enforce.navTick ?? 0;
  const rel = (t: number) => t - nav0;

  const rows = useMemo<Row[]>(() => {
    const r: Row[] = frames.map((f, i) => {
      if (i > idx) return { step: i };
      const p = mode === "ENFORCE" ? f.enforce : f.shadow;
      return {
        step: i,
        tick: rel(p.tick),
        ema: rel(p.ema),
        prevClose: rel(p.prevClose),
        nav: rel(p.navTick),
        band: [rel(p.bandLo), rel(p.bandHi)],
        label: f.label,
      };
    });
    for (const v of model.report.verdicts) {
      if (v.mode !== mode || v.action === "REBASE") continue;
      const i = model.frameIndexOfBlock(v.blockNumber);
      if (i > idx || !r[i]) continue;
      if (v.approved) r[i].ok = rel(v.tick);
      else r[i].bad = rel(v.tick);
    }
    return r;
  }, [frames, idx, mode, model]);

  const dir = model.yieldIsCurrency1 ? "↑ = sUSDe cheaper than NAV" : "↓ = sUSDe cheaper than NAV";
  const cur = frames[idx];
  const p = cur ? (mode === "ENFORCE" ? cur.enforce : cur.shadow) : undefined;

  return (
    <Card className="flex flex-col">
      <CardHeader
        title="Pool price vs NAV band"
        hint={`ticks relative to the starting NAV (1 tick ≈ 1 bp, ${dir})`}
        right={
          <div className="flex rounded-lg border border-border p-0.5 text-xs font-medium" role="tablist" aria-label="Pool">
            {(["ENFORCE", "SHADOW"] as Mode[]).map((m) => (
              <button
                key={m}
                role="tab"
                aria-selected={mode === m}
                onClick={() => setMode(m)}
                className={cn("rounded-md px-2.5 py-1", mode === m ? "bg-card-2 text-fg" : "text-muted hover:text-fg")}
              >
                {m === "ENFORCE" ? "Enforce pool" : "Shadow twin"}
              </button>
            ))}
          </div>
        }
      />
      <CardContent className="flex-1 pt-2">
        <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          <Legend color="var(--chart-tick)" label="pool tick" />
          <Legend color="var(--chart-ema)" label="EMA (price memory)" dashed />
          <Legend color="var(--chart-prev)" label="prev-block close" dashed />
          <Legend color="var(--chart-nav)" label="NAV" />
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-4 rounded-sm" style={{ background: "var(--band)", border: "1px solid var(--band-line)" }} />
            mandate band
          </span>
          <span className="inline-flex items-center gap-1.5"><Dot color="var(--ok)" /> approved</span>
          <span className="inline-flex items-center gap-1.5"><Dot color="var(--bad)" /> rejected</span>
        </div>
        <div className="h-[300px] w-full sm:h-[340px]">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={rows} margin={{ top: 8, right: 12, bottom: 4, left: -8 }}>
              <CartesianGrid stroke="var(--grid)" vertical={false} />
              <XAxis
                dataKey="step"
                type="number"
                domain={[0, Math.max(1, frames.length - 1)]}
                tick={{ fill: "var(--muted)", fontSize: 11 }}
                tickLine={false}
                axisLine={{ stroke: "var(--border)" }}
                label={{ value: "scenario step", position: "insideBottomRight", offset: -2, fill: "var(--muted)", fontSize: 11 }}
              />
              <YAxis
                tick={{ fill: "var(--muted)", fontSize: 11 }}
                tickLine={false}
                axisLine={false}
                width={44}
                domain={["dataMin - 4", "dataMax + 4"]}
                allowDecimals={false}
              />
              <Tooltip content={<ChartTip nav0={nav0} />} />
              <Area dataKey="band" stroke="var(--band-line)" strokeDasharray="3 3" fill="var(--band)" isAnimationActive={false} />
              <ReferenceLine y={0} stroke="var(--border)" />
              <Line dataKey="nav" stroke="var(--chart-nav)" strokeWidth={1.5} dot={false} isAnimationActive={false} type="stepAfter" />
              <Line dataKey="prevClose" stroke="var(--chart-prev)" strokeWidth={1.25} strokeDasharray="2 3" dot={false} isAnimationActive={false} type="stepAfter" />
              <Line dataKey="ema" stroke="var(--chart-ema)" strokeWidth={2} strokeDasharray="6 3" dot={false} isAnimationActive={false} />
              <Line dataKey="tick" stroke="var(--chart-tick)" strokeWidth={2.25} dot={false} isAnimationActive={false} type="stepAfter" />
              <Scatter dataKey="ok" fill="var(--ok)" shape={<VerdictDot color="var(--ok)" />} isAnimationActive={false} />
              <Scatter dataKey="bad" fill="var(--bad)" shape={<VerdictDot color="var(--bad)" cross />} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        {p && (
          <div className="mt-2 grid grid-cols-2 gap-2 text-xs sm:grid-cols-5">
            <Stat k="tick" v={p.tick} />
            <Stat k="prev close" v={p.prevClose} />
            <Stat k="EMA" v={p.ema} />
            <Stat k="NAV tick" v={p.navTick} />
            <Stat k="band" v={`[${p.bandLo}, ${p.bandHi})`} />
          </div>
        )}
        <VaultStrip model={model} idx={idx} mode={mode} />
      </CardContent>
    </Card>
  );
}

function VaultStrip({ model, idx, mode }: { model: Model; idx: number; mode: Mode }) {
  const f = model.rec.frames[idx];
  if (!f) return null;
  const nav0 = model.rec.frames[0].enforce.navTick;
  return (
    <div className="mt-3 space-y-1.5">
      <p className="text-[11px] font-medium uppercase tracking-wide text-muted">Active ranges ({mode === "ENFORCE" ? "enforce" : "shadow"})</p>
      {model.rec.meta.allocators.map((a) => {
        const v = mode === "ENFORCE" ? a.enforceVault : a.shadowVault;
        const h = f.vaults.find((x) => x.vault.toLowerCase() === v.toLowerCase());
        const tag = tagOf(model, v);
        const has = h && BigInt(h.activeLiquidity) > 0n;
        return (
          <div key={v} className="flex items-center gap-2 text-xs">
            <span className="w-24 shrink-0 truncate" title={a.label}>
              <Dot color={tag?.color ?? "var(--muted)"} /> {a.label}
            </span>
            <span className="tabular text-muted">
              {has ? `[${h!.activeL - nav0}, ${h!.activeU - nav0})  width ${h!.activeU - h!.activeL}` : "no active range"}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function Stat({ k, v }: { k: string; v: number | string }) {
  return (
    <div className="rounded-lg bg-card-2 px-2 py-1.5">
      <div className="text-[10px] uppercase tracking-wide text-muted">{k}</div>
      <div className="tabular font-mono text-[13px]">{v}</div>
    </div>
  );
}

function Legend({ color, label, dashed }: { color: string; label: string; dashed?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <svg width="18" height="6" aria-hidden>
        <line x1="0" y1="3" x2="18" y2="3" stroke={color} strokeWidth="2" strokeDasharray={dashed ? "4 3" : undefined} />
      </svg>
      {label}
    </span>
  );
}

function Dot({ color }: { color: string }) {
  return <span className="inline-block h-2 w-2 rounded-full align-middle" style={{ background: color }} />;
}

function VerdictDot(props: { cx?: number; cy?: number; color: string; cross?: boolean }) {
  const { cx, cy, color, cross } = props;
  if (cx == null || cy == null || !Number.isFinite(cx) || !Number.isFinite(cy)) return null;
  return (
    <g>
      <circle cx={cx} cy={cy} r={7} fill={color} stroke="var(--card)" strokeWidth={2} />
      {cross ? (
        <path d={`M${cx - 3},${cy - 3}L${cx + 3},${cy + 3}M${cx + 3},${cy - 3}L${cx - 3},${cy + 3}`} stroke="white" strokeWidth={1.8} />
      ) : (
        <path d={`M${cx - 3.2},${cy}L${cx - 0.8},${cy + 2.6}L${cx + 3.4},${cy - 2.6}`} stroke="white" strokeWidth={1.8} fill="none" />
      )}
    </g>
  );
}

function ChartTip({ active, payload, nav0 }: { active?: boolean; payload?: { payload: Row }[]; nav0: number }) {
  if (!active || !payload?.length) return null;
  const r = payload[0].payload;
  if (r.tick === undefined) return null;
  const abs = (x?: number) => (x === undefined ? "–" : `${x + nav0} (${x >= 0 ? "+" : ""}${x})`);
  return (
    <div className="max-w-[260px] rounded-lg border border-border bg-card px-3 py-2 text-xs shadow-lg">
      <div className="mb-1 font-semibold">step {r.step}</div>
      {r.label && <div className="mb-1.5 text-muted">{r.label}</div>}
      <div className="tabular grid grid-cols-[auto_1fr] gap-x-3 font-mono">
        <span className="text-muted">tick</span><span>{abs(r.tick)}</span>
        <span className="text-muted">EMA</span><span>{abs(r.ema)}</span>
        <span className="text-muted">prev</span><span>{abs(r.prevClose)}</span>
        <span className="text-muted">NAV</span><span>{abs(r.nav)}</span>
      </div>
    </div>
  );
}
