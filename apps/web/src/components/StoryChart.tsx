import { motion } from "motion/react";
import { useMemo, useState } from "react";
import { Area, ComposedChart, Line, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis } from "recharts";
import type { Mode } from "@adh/types.ts";
import { cn } from "@/lib/utils";
import type { Model } from "@/lib/view";

interface Row {
  step: number;
  price?: number;
  memory?: number;
  band?: [number, number];
  bad?: number;
}

/** Price vs the NAV band and the hook's price memory. Ticks are shown as bps from NAV (1 tick ≈ 1 bp). */
export function StoryChart({ model, idx, tall }: { model: Model; idx: number; tall?: boolean }) {
  const [mode, setMode] = useState<Mode>("ENFORCE");
  const frames = model.rec.frames;

  const rows = useMemo<Row[]>(() => {
    const r: Row[] = frames.map((f, i) => {
      const p = mode === "ENFORCE" ? f.enforce : f.shadow;
      const rel = (t: number) => t - p.navTick; // distance from NAV, so the band stays put when NAV grows
      const band: [number, number] = [rel(p.bandLo), rel(p.bandHi)]; // the allowed zone is known for the whole run
      return i > idx ? { step: i, band } : { step: i, price: rel(p.tick), memory: rel(p.ema), band };
    });
    if (mode !== "ENFORCE") return r; // the twin executes everything: nothing to mark
    for (const v of model.report.verdicts) {
      if (v.mode !== "ENFORCE" || v.approved || v.action === "REBASE") continue;
      const i = model.frameIndexOfBlock(v.blockNumber);
      if (i > idx || !r[i] || r[i].price === undefined) continue;
      r[i].bad = r[i].price;
    }
    return r;
  }, [frames, idx, mode, model]);

  const cur = frames[Math.min(idx, frames.length - 1)];
  const ticks = cur ? [cur.enforce.bandLo - cur.enforce.navTick, 0, cur.enforce.bandHi - cur.enforce.navTick - 1] : [0];

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted">
        <Key line="var(--chart-tick)" label="Pool price" />
        <Key line="var(--chart-ema)" label="Price memory" dashed />
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-4 rounded-[3px]" style={{ background: "var(--band)", boxShadow: "inset 0 0 0 1px var(--band-line)" }} />
          NAV band
        </span>
        <div className="relative ml-auto flex text-xs font-medium" role="tablist" aria-label="Pool">
          {(["ENFORCE", "SHADOW"] as Mode[]).map((m) => (
            <button
              key={m}
              role="tab"
              aria-selected={mode === m}
              onClick={() => setMode(m)}
              className={cn("relative px-2 py-1 transition-colors duration-150", mode === m ? "text-fg" : "text-muted hover:text-fg")}
            >
              {mode === m && (
                <motion.span layoutId="pool-underline" className="absolute inset-x-2 -bottom-0.5 h-px bg-fg" transition={{ type: "spring", duration: 0.3, bounce: 0 }} />
              )}
              {m === "ENFORCE" ? "Protected pool" : "Shadow twin"}
            </button>
          ))}
        </div>
      </div>
      <div className={cn("w-full", tall ? "h-[420px] sm:h-[520px]" : "h-[280px] sm:h-[360px]")}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={rows} margin={{ top: 6, right: 4, bottom: 0, left: 0 }}>
            <XAxis dataKey="step" type="number" domain={[0, Math.max(1, frames.length - 1)]} hide />
            <YAxis
              tick={{ fill: "var(--muted)", fontSize: 11 }}
              tickLine={false}
              axisLine={false}
              width={34}
              domain={[(lo: number) => Math.min(-20, lo - 4), (hi: number) => Math.max(40, hi + 4)]}
              ticks={ticks}
              tickFormatter={(v: number) => (v === 0 ? "NAV" : `${v > 0 ? "+" : ""}${v}`)}
            />
            <Tooltip content={<Tip />} cursor={{ stroke: "var(--border)" }} />
            <Area dataKey="band" stroke="none" fill="var(--band)" isAnimationActive={false} />
            <Line dataKey="memory" stroke="var(--chart-ema)" strokeWidth={1.75} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
            <Line dataKey="price" stroke="var(--chart-tick)" strokeWidth={2.25} dot={false} isAnimationActive={false} type="stepAfter" />
            <Scatter dataKey="bad" shape={<RejectDot />} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

function RejectDot(props: { cx?: number; cy?: number }) {
  const { cx, cy } = props;
  if (cx == null || cy == null || !Number.isFinite(cx) || !Number.isFinite(cy)) return null;
  return (
    <g className="verdict-dot">
      <circle cx={cx} cy={cy} r={9} fill="var(--bad)" opacity={0.18} />
      <circle cx={cx} cy={cy} r={4.5} fill="var(--bad)" stroke="var(--bg)" strokeWidth={2} />
    </g>
  );
}

function Key({ line, label, dashed }: { line: string; label: string; dashed?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <svg width="16" height="6" aria-hidden>
        <line x1="0" y1="3" x2="16" y2="3" stroke={line} strokeWidth="2" strokeDasharray={dashed ? "4 3" : undefined} />
      </svg>
      {label}
    </span>
  );
}

function Tip({ active, payload }: { active?: boolean; payload?: { payload: Row }[] }) {
  const r = payload?.[0]?.payload;
  if (!active || !r || r.price === undefined) return null;
  const bps = (v?: number) => (v === undefined ? "–" : `${v > 0 ? "+" : ""}${v} bps`);
  return (
    <div className="rounded-lg bg-card px-3 py-2 text-xs shadow-[var(--shadow-pop)]">
      <div className="text-muted">Step {r.step + 1}</div>
      <div className="mt-1 tabular">
        Price <span className="font-medium">{bps(r.price)}</span> from NAV
      </div>
      <div className="tabular text-muted">Memory {bps(r.memory)}</div>
    </div>
  );
}
