import { motion } from "motion/react";
import { useMemo, useState, type ReactNode } from "react";
import { ArrowUp } from "lucide-react";
import { Area, ComposedChart, Line, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis } from "recharts";
import type { Mode } from "@adh/types.ts";
import { cn } from "@/lib/utils";
import type { Model } from "@/lib/view";
import { Term } from "./Term";

interface Row {
  step: number;
  price?: number;
  memory?: number;
  band?: [number, number];
  bad?: number;
}

/** Price vs the NAV band and the hook's price memory, in bps from NAV (1 tick ≈ 1 bp). Up always means sUSDe is
 *  cheaper than NAV, whichever token sorts first (a discount is a higher tick only when sUSDe is currency1). */
export function StoryChart({ model, idx, rejectedAt, tall }: { model: Model; idx: number; rejectedAt: number[]; tall?: boolean }) {
  const [mode, setMode] = useState<Mode>("ENFORCE");
  const frames = model.rec.frames;
  const dir = model.yieldIsCurrency1 ? 1 : -1;

  const rows = useMemo<Row[]>(() => {
    const r: Row[] = frames.map((f, i) => {
      const p = mode === "ENFORCE" ? f.enforce : f.shadow;
      const rel = (t: number) => dir * (t - p.navTick); // distance from NAV, so the band stays put when NAV grows
      const ends = [rel(p.bandLo), rel(p.bandHi)];
      const band: [number, number] = [Math.min(...ends), Math.max(...ends)]; // the allowed zone is known for the whole run
      return i > idx ? { step: i, band } : { step: i, price: rel(p.tick), memory: rel(p.ema), band };
    });
    if (mode !== "ENFORCE") return r; // the twin executes everything: nothing to mark
    for (const i of rejectedAt) if (i <= idx && r[i]?.price !== undefined) r[i].bad = r[i].price;
    return r;
  }, [frames, idx, mode, dir, rejectedAt]);

  // band edges as axis labels ([lo, hi) in ticks, so the last tick inside is hi - 1)
  const cur = frames[Math.min(idx, frames.length - 1)]?.enforce;
  const ticks = cur
    ? dir > 0
      ? [cur.bandLo - cur.navTick, 0, cur.bandHi - 1 - cur.navTick]
      : [cur.navTick - (cur.bandHi - 1), 0, cur.navTick - cur.bandLo]
    : [0];

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="text-sm font-medium">
          Price against fair value <span className="font-normal text-muted">· in <Term k="bps">bps</Term> from <Term k="nav">NAV</Term></span>
        </p>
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
              {m === "ENFORCE" ? "Protected pool" : "Unprotected twin"}
            </button>
          ))}
        </div>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted">
        <Key line="var(--chart-tick)" label="Pool price" />
        <Key line="var(--chart-ema)" label={<Term k="memory">Price memory</Term>} dashed />
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-4 rounded-[3px]" style={{ background: "var(--band)", boxShadow: "inset 0 0 0 1px var(--band-line)" }} />
          <Term k="band">Allowed band</Term>
        </span>
        {mode === "ENFORCE" && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-bad" /> Move refused
          </span>
        )}
        <span className="inline-flex items-center gap-1">
          <ArrowUp size={12} /> sUSDe cheaper than NAV
        </span>
      </div>
      <p className="-mt-1 mb-3 max-w-2xl text-xs leading-relaxed text-muted">
        Liquidity may move only while the price is inside the band and matches its memory. A price pushed a moment ago doesn't match yet.
      </p>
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

function Key({ line, label, dashed }: { line: string; label: ReactNode; dashed?: boolean }) {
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
  const vsNav = (v?: number) => (v === undefined ? "–" : v === 0 ? "at NAV" : `${Math.abs(v)} bps ${v > 0 ? "below" : "above"} NAV`);
  return (
    <div className="rounded-lg bg-card px-3 py-2 text-xs shadow-[var(--shadow-pop)]">
      <div className="text-muted">Step {r.step + 1}</div>
      <div className="mt-1 tabular">
        sUSDe <span className="font-medium">{vsNav(r.price)}</span>
      </div>
      <div className="tabular text-muted">Price memory {vsNav(r.memory)}</div>
    </div>
  );
}
