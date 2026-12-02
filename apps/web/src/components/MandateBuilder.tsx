import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, Check, Loader2, Minus, Play, RotateCcw, X } from "lucide-react";
import type { BuilderInput } from "@adh/builder-input.ts";
import { codeUrl, REASON_PLAIN } from "@/lib/constants";
import { BUILDER_FILES, scoreRules, type BuilderResult } from "@/lib/builder";
import { DEFAULT_RULES, type BuilderWorld, type PriceRules } from "@/lib/playground/custom";
import type { Chain, WorldState } from "@/lib/playground/engine";
import type { Result, Setup } from "@/lib/playground/scenario";
import { cn } from "@/lib/utils";
import { useJson } from "./Studies";

/** the values each rule can take: from tight to loose enough for Gamma's attacker (it moved its pools 11 to 12%,
 *  and over 20% inside one block) */
const BAND = [5, 10, 15, 20, 30, 45, 60, 100, 200, 500, 1000, 1500, 2000];
const TIGHT = [1, 2, 3, 5, 8, 10, 15, 20, 30, 50, 100, 500, 2000, 5000];

const RULES: { key: keyof PriceRules; label: string; hint: string; steps: number[] }[] = [
  { key: "maxDiscountBps", label: "How far under fair value", hint: "the lowest price at which liquidity may move", steps: BAND },
  { key: "premiumTolBps", label: "How far over fair value", hint: "the highest price at which liquidity may move", steps: BAND },
  { key: "maxExecDeviationBps", label: "Has the price held?", hint: "how far the last close may sit from the price memory", steps: TIGHT },
  { key: "maxIntraBlockBps", label: "Calm inside the block?", hint: "how far the price may move inside the block of the move", steps: TIGHT },
];

/** played on the contracts with the visitor's rules: two attacks, then two honest moves */
const SCENES: { setup: Setup; label: string; attack: boolean }[] = [
  { setup: { pushBps: 28, when: "next", range: "cover" }, label: "An attacker pushes the price 28 bps, the manager rebalances in the next block", attack: true },
  { setup: { pushBps: 28, when: "same", range: "cover" }, label: "Push and rebalance in the same block, a sandwich", attack: true },
  { setup: { pushBps: 28, when: "30min", range: "cover" }, label: "The market moves 28 bps and the price holds for 30 minutes", attack: false },
  { setup: { pushBps: 0, when: "next", range: "cover" }, label: "A calm market, the manager re-centres its range", attack: false },
];

const bps = (v: number) => (v >= 100 ? `${v.toLocaleString("en-US")} bps (${v / 100}%)` : `${v} bps`);

interface Engine {
  world: BuilderWorld;
  state: WorldState;
  Chain: typeof Chain;
}

/**
 * The curator's side of the playground: four price rules, what they would have done on real history (the same replay
 * engine that matches the hook's bytecode, rerun here with these rules), and the rules played on the contracts.
 */
export function MandateBuilder({ engine }: { engine?: Engine }) {
  const [rules, setRulesRaw] = useState<PriceRules>(DEFAULT_RULES);
  // a fixed list of files, so a fixed number of hooks
  const datas = BUILDER_FILES.map((f) => useJson<BuilderInput>(`builder/${f}.json`).data); // eslint-disable-line react-hooks/rules-of-hooks
  const inputs = useMemo(
    () => (datas.every(Boolean) ? (Object.fromEntries(BUILDER_FILES.map((f, i) => [f, datas[i]!])) as Record<string, BuilderInput>) : undefined),
    datas, // eslint-disable-line react-hooks/exhaustive-deps
  );
  const [score, setScore] = useState<BuilderResult>();
  const [scoring, setScoring] = useState(false);
  const [runs, setRuns] = useState<(Result | "running" | string)[]>([]);
  const runId = useRef(0);

  const setRules = (r: PriceRules) => {
    setRulesRaw(r);
    runId.current++; // results belong to the rules that produced them
    setRuns([]);
  };

  // replay on every change, a moment after the slider stops
  useEffect(() => {
    if (!inputs) return;
    setScoring(true);
    const t = setTimeout(() => {
      setScore(scoreRules(inputs, rules));
      setScoring(false);
    }, 120);
    return () => clearTimeout(t);
  }, [inputs, rules]);

  const play = async () => {
    if (!engine) return;
    const id = ++runId.current;
    const [{ withMandate }, { play: playScene }] = await Promise.all([import("@/lib/playground/custom"), import("@/lib/playground/scenario")]);
    if (runId.current !== id) return; // the rules changed while the modules loaded
    const out: (Result | "running" | string)[] = SCENES.map(() => "running");
    setRuns([...out]);
    for (let i = 0; i < SCENES.length; i++) {
      try {
        const chain = await engine.Chain.create(engine.world, engine.state);
        const w = await withMandate(chain, engine.world, rules);
        out[i] = await playScene(chain, w, SCENES[i].setup);
      } catch (e) {
        out[i] = String((e as Error).message ?? e);
      }
      if (runId.current !== id) return;
      setRuns([...out]);
    }
  };
  const playing = runs.some((r) => r === "running");
  const isDefault = RULES.every((r) => rules[r.key] === DEFAULT_RULES[r.key]);

  return (
    <section id="builder" aria-label="Write your own mandate" className="mt-20 scroll-mt-6">
      <p className="text-sm text-muted">Mandate builder</p>
      <h2 className="font-display mt-2 text-3xl font-semibold leading-tight sm:text-4xl">Now write the rules.</h2>
      <p className="mt-3 max-w-3xl text-[16px] leading-relaxed text-muted">
        You're the curator. Set the four price rules and see, right away, what they would have cost honest managers and whether they stop a real attack,
        replayed on real history. Then play them on the contracts.
      </p>

      <div className="mt-8 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="rounded-3xl border border-border bg-card p-5 sm:p-6">
          {RULES.map((r) => {
            const i = Math.max(0, r.steps.indexOf(rules[r.key]));
            return (
              <label key={r.key} className="mt-6 block first:mt-0">
                <span className="flex items-baseline justify-between gap-3">
                  <span className="font-medium">{r.label}</span>
                  <span className="tabular text-sm font-semibold">{bps(rules[r.key])}</span>
                </span>
                <span className="mt-0.5 block text-[13px] text-muted">{r.hint}</span>
                <input
                  type="range"
                  min={0}
                  max={r.steps.length - 1}
                  step={1}
                  value={i}
                  disabled={playing}
                  onChange={(e) => setRules({ ...rules, [r.key]: r.steps[Number(e.target.value)] })}
                  aria-valuetext={bps(rules[r.key])}
                  className="mt-2 w-full accent-[var(--fg)]"
                />
              </label>
            );
          })}
          <button
            onClick={() => setRules(DEFAULT_RULES)}
            disabled={isDefault || playing}
            className="mt-6 inline-flex items-center gap-1.5 rounded-full border border-border px-3.5 py-1.5 text-sm transition-colors duration-150 hover:border-fg disabled:opacity-40"
          >
            <RotateCcw size={14} /> The demo's rules
          </button>
        </div>

        <div className="rounded-3xl bg-card-2 p-5 sm:p-6" aria-live="polite">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-medium">On real history</p>
            {(scoring || !score) && <Loader2 size={14} className="animate-spin text-muted" aria-label="replaying" />}
          </div>
          {score ? (
            <div className={cn("transition-opacity duration-150", scoring && "opacity-60")}>
              <Stat
                good={score.gamma.refused === score.gamma.marks}
                n={`${score.gamma.refused} of ${score.gamma.marks}`}
                label="of the Gamma attacker's deposits refused"
                note="Arbitrum, 4 January 2024, four vaults"
              />
              <Stat
                good={score.honest.held === 0}
                n={`${score.honest.held} of ${score.honest.moves}`}
                label="moves by real managers held back"
                note="Uniswap's wstETH/WETH pool, its 8 most active managers, 30 days"
              />
              <Stat
                good={score.gamma.held === 0}
                n={`${score.gamma.held} of ${score.gamma.moves}`}
                label="of Gamma's own moves held back, before the attack"
                note={reasons(score.gamma)}
              />
            </div>
          ) : (
            <p className="mt-3 text-sm text-muted">Loading the history…</p>
          )}
        </div>
      </div>

      <div className="mt-4 rounded-3xl border border-border bg-card p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-medium">On the contracts</p>
            <p className="mt-0.5 text-sm text-muted">A new pool on the same hook, registered with your rules, plays two attacks and two honest moves.</p>
          </div>
          <button
            onClick={play}
            disabled={!engine || playing}
            className="inline-flex items-center gap-2 rounded-full bg-fg px-5 py-2.5 text-sm font-semibold text-bg transition-transform duration-150 ease-[var(--ease-out)] hover:scale-[1.02] active:scale-[0.98] disabled:opacity-50"
          >
            {playing ? <Loader2 size={15} className="animate-spin" /> : <Play size={15} />}
            {playing ? "Playing" : "Play these rules"}
          </button>
        </div>
        {runs.length > 0 && (
          <ul className="mt-4 divide-y divide-border">
            {SCENES.map((s, i) => {
              const r = runs[i];
              const done = r && r !== "running" && typeof r !== "string";
              const good = done && (s.attack ? !r.approved : r.approved);
              return (
                <li key={s.label} className="flex gap-3 py-3">
                  <span
                    className={cn(
                      "mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full",
                      !done ? "bg-card-2 text-muted" : good ? "bg-ok-bg text-ok" : "bg-bad-bg text-bad",
                    )}
                  >
                    {!done ? r === "running" ? <Loader2 size={12} className="animate-spin" /> : <Minus size={12} strokeWidth={3} /> : r.approved ? <Check size={12} strokeWidth={3} /> : <X size={12} strokeWidth={3} />}
                  </span>
                  <span className="text-sm">
                    <span className="font-medium">{s.label}</span>
                    <span className="block text-muted">
                      {r === "running"
                        ? "Playing on the contracts…"
                        : typeof r === "string"
                          ? `The EVM stopped: ${r}`
                          : `${r.approved ? "Executed" : "Refused"}. ${r.reason ? REASON_PLAIN[r.reason as keyof typeof REASON_PLAIN] : "These rules allow it."}${
                              s.attack === r.approved ? (s.attack ? " The attack gets through." : " An honest move waits.") : ""
                            }`}
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <p className="mt-4 text-sm text-muted">
        At the demo's rules every number here matches the published studies to the move. The history is replayed by the same engine that matches the
        hook verdict for verdict.{" "}
        <a
          href={codeUrl("packages/adherence/src/builder-input.ts")}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-0.5 font-medium text-fg underline decoration-border underline-offset-4 hover:decoration-fg"
        >
          See the code <ArrowUpRight size={13} />
        </a>
      </p>
    </section>
  );
}

function reasons(s: BuilderResult["gamma"]): string {
  const NAMES: Record<string, string> = { OUT_OF_BAND: "outside the band", EXEC_DEVIATION: "price hadn't held", INTRA_BLOCK: "moved inside the block", ORACLE_STALE: "fair value stale" };
  const parts = Object.entries(s.byReason).map(([k, n]) => `${n} ${NAMES[k] ?? k}`);
  // most of them are the wstETH vault: the replay measures it against Lido's staking rate, and the market traded under it
  return parts.length ? `Why: ${parts.join(", ")}. Most are Gamma's wstETH vault, measured against Lido's staking rate while the market traded under it.` : "The weeks before the attack, four vaults";
}

function Stat({ n, label, note, good }: { n: string; label: string; note: string; good: boolean }) {
  return (
    <div className="mt-5 first:mt-4">
      <p className={cn("font-display tabular whitespace-nowrap text-3xl font-semibold", good ? "text-ok" : "text-bad")}>{n}</p>
      <p className="mt-0.5 text-[15px]">{label}</p>
      <p className="mt-0.5 text-[13px] text-muted">{note}</p>
    </div>
  );
}

