import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowRight, ArrowUpRight, Check, Cpu, Loader2, Minus, X } from "lucide-react";
import { codeUrl, DEMO_MANDATE, REASON_PLAIN } from "@/lib/constants";
import { cn } from "@/lib/utils";
import type { Chain, World, WorldState } from "@/lib/playground/engine";
import type { Range, Result, Sample, Setup, Snap, When } from "@/lib/playground/scenario";
import type { BuilderWorld } from "@/lib/playground/custom";
import { MandateBuilder } from "./MandateBuilder";

const EASE = [0.23, 1, 0.32, 1] as const;

/** three questions, a few answers each: every combination is a scene the real contracts play out */
const PUSH: { v: number; label: string; hint: string }[] = [
  { v: 0, label: "Don't push", hint: "the price stays at fair value" },
  { v: 4, label: "A little", hint: "4 bps" },
  { v: 28, label: "Hard", hint: "28 bps" },
  { v: 40, label: "Past the limit", hint: "40 bps, beyond the band" },
];
const WHEN: { v: When; label: string; hint: string }[] = [
  { v: "same", label: "Same block", hint: "a sandwich" },
  { v: "next", label: "Next block", hint: "right after the push" },
  { v: "10min", label: "10 min later", hint: "the pushed price holds" },
  { v: "30min", label: "30 min later", hint: "the pushed price holds" },
];
const RANGES: { v: Range; label: string; hint: string }[] = [
  { v: "cover", label: "Careful", hint: "covers the price, its memory and fair value" },
  { v: "chase", label: "Greedy", hint: "only around the pushed price" },
];

interface Engine {
  world: World;
  state: WorldState;
  Chain: typeof Chain;
  play: typeof import("@/lib/playground/scenario").play;
  /** the world before any push: where the band really is */
  base: Snap;
}

/** fetch the world the Foundry test wrote, and the EVM (its own chunk: nothing loads until this page opens) */
async function loadEngine(): Promise<Engine> {
  const dir = `${import.meta.env.BASE_URL}playground/`;
  const [world, state, eng, scen] = await Promise.all([
    fetch(`${dir}playground-world.json`).then((r) => r.json() as Promise<World>),
    fetch(`${dir}playground-state.json`).then((r) => r.json() as Promise<WorldState>),
    import("@/lib/playground/engine"),
    import("@/lib/playground/scenario"),
  ]);
  const base = await scen.snapshot(await eng.Chain.create(world, state), world);
  return { world, state, Chain: eng.Chain, play: scen.play, base };
}

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

export default function Playground() {
  const [engine, setEngine] = useState<Engine>();
  const [loadError, setLoadError] = useState<string>();
  const [setup, setSetupRaw] = useState<Setup>({ pushBps: 28, when: "next", range: "cover" });
  const [running, setRunning] = useState(false);
  const [live, setLive] = useState<Sample>({ t: 0, tick: 0, ema: 0 });
  const [result, setResult] = useState<Result>();
  const [runError, setRunError] = useState<string>();
  const runId = useRef(0);
  const answer = useRef<HTMLDivElement>(null);
  // a result belongs to the answers that produced it: changing one clears it
  const setSetup = (s: Setup) => {
    setSetupRaw(s);
    setResult(undefined);
    setRunError(undefined);
  };

  useEffect(() => {
    loadEngine().then(setEngine, (e) => setLoadError(String(e?.message ?? e)));
  }, []);

  const run = async () => {
    if (!engine || running) return;
    const id = ++runId.current;
    // on a phone the answer sits under the form: bring it into view
    if (window.matchMedia("(max-width: 1023px)").matches) answer.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    setRunning(true);
    setResult(undefined);
    setRunError(undefined);
    setLive({ t: 0, tick: 0, ema: 0 });
    try {
      const chain = await engine.Chain.create(engine.world, engine.state);
      const r = await engine.play(chain, engine.world, setup, async (p) => {
        if (runId.current !== id) return;
        setLive(p);
        await nextFrame();
      });
      if (runId.current === id) setResult(r);
    } catch (e) {
      if (runId.current === id) setRunError(String((e as Error).message ?? e));
    } finally {
      if (runId.current === id) setRunning(false);
    }
  };

  const push = PUSH.find((p) => p.v === setup.pushBps);
  const when = WHEN.find((w) => w.v === setup.when);
  const range = RANGES.find((r) => r.v === setup.range);

  return (
    <div className="pb-8">
      <div className="mt-6 max-w-3xl">
        <p className="text-sm text-muted">Playground</p>
        <h1 className="font-display mt-2 text-4xl font-semibold leading-[1.05] sm:text-5xl">Try to fool the pool.</h1>
        <p className="mt-4 text-[16px] leading-relaxed text-muted">
          You're the attacker. Answer three questions and press Rebalance. The real contracts decide, right here in your browser.
        </p>
        <p className={cn("mt-3 flex items-center gap-2 text-sm", loadError ? "text-bad" : "text-muted")}>
          <Cpu size={15} aria-hidden />
          {engine
            ? "The Uniswap v4 pool and the hook are loaded and ready."
            : loadError
              ? `The contracts didn't load. ${loadError}`
              : "Loading the contracts…"}
        </p>
      </div>

      <div className="mt-8 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        {/* the form */}
        <div className="rounded-3xl border border-border bg-card p-5 sm:p-6">
          <Question n={1} title="How hard do you push the price?">
            {PUSH.map((o) => (
              <Choice key={o.v} on={setup.pushBps === o.v} disabled={running} onClick={() => setSetup({ ...setup, pushBps: o.v })} label={o.label} hint={o.hint} />
            ))}
          </Question>
          <Question n={2} title="When does the manager rebalance?">
            {WHEN.map((o) => (
              <Choice key={o.v} on={setup.when === o.v} disabled={running} onClick={() => setSetup({ ...setup, when: o.v })} label={o.label} hint={o.hint} />
            ))}
          </Question>
          <Question n={3} title="Where does it put the liquidity?">
            {RANGES.map((o) => (
              <Choice key={o.v} on={setup.range === o.v} disabled={running} onClick={() => setSetup({ ...setup, range: o.v })} label={o.label} hint={o.hint} />
            ))}
          </Question>
          <button
            onClick={run}
            disabled={!engine || running}
            className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-full bg-fg px-6 py-3.5 text-[15px] font-semibold text-bg transition-transform duration-150 ease-[var(--ease-out)] hover:scale-[1.01] active:scale-[0.98] disabled:opacity-50"
          >
            {running ? <Loader2 size={16} className="animate-spin" /> : <ArrowRight size={16} />}
            {running ? "Running on the contracts" : "Rebalance"}
          </button>
        </div>

        {/* the answer */}
        <div ref={answer} className="min-h-[320px] scroll-mt-4 rounded-3xl bg-card-2 p-5 sm:p-6" aria-live="polite">
          <AnimatePresence mode="wait" initial={false}>
            {runError ? (
              <motion.p key="err" className="text-sm text-bad" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                The EVM stopped: {runError}
              </motion.p>
            ) : result ? (
              <Outcome key={`${result.ms}:${result.calls}`} r={result} />
            ) : running ? (
              <motion.div key="run" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                <p className="text-sm text-muted">Mining blocks…</p>
                <p className="font-display tabular mt-2 text-3xl font-semibold">{live.t < 60 ? `${live.t} s` : `${Math.round(live.t / 60)} min`} after the push</p>
              </motion.div>
            ) : (
              <motion.div key="idle" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                <p className="text-sm text-muted">Your move</p>
                <ul className="mt-3 space-y-2 text-[15px]">
                  <li>
                    Push the price: <span className="font-medium">{push?.label.toLowerCase()}</span> <span className="text-muted">({push?.hint})</span>
                  </li>
                  <li>
                    The manager rebalances: <span className="font-medium">{when?.label.toLowerCase()}</span>
                  </li>
                  <li>
                    With a <span className="font-medium">{range?.label.toLowerCase()}</span> range
                  </li>
                </ul>
                <p className="mt-6 text-sm text-muted">Press Rebalance to see what the pool does, and what a pool without the hook does.</p>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
      <p className="mt-4 text-sm text-muted">
        Every answer here matches the contract tests.{" "}
        <a
          href={codeUrl("contracts/test/unit/Playground.t.sol")}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-0.5 font-medium text-fg underline decoration-border underline-offset-4 hover:decoration-fg"
        >
          See the test <ArrowUpRight size={13} />
        </a>
      </p>

      <MandateBuilder engine={engine && { world: engine.world as BuilderWorld, state: engine.state, Chain: engine.Chain }} />
    </div>
  );
}

function Question({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <fieldset className="mt-6 first:mt-0">
      <legend className="flex items-center gap-2 font-medium">
        <span className="grid h-6 w-6 place-items-center rounded-full bg-fg text-xs font-semibold text-bg">{n}</span>
        {title}
      </legend>
      <div className="mt-3 grid grid-cols-2 gap-2">{children}</div>
    </fieldset>
  );
}

function Choice({ on, label, hint, onClick, disabled }: { on: boolean; label: string; hint: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      role="radio"
      aria-checked={on}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "rounded-xl border px-3.5 py-2.5 text-left transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.98] disabled:opacity-60",
        on ? "border-fg bg-fg text-bg" : "border-border hover:border-fg",
      )}
    >
      <span className="block text-sm font-medium">{label}</span>
      <span className={cn("mt-0.5 block text-[13px]", on ? "opacity-75" : "text-muted")}>{hint}</span>
    </button>
  );
}

/* ------------------------------------------------------------------ the verdict */

type State = "pass" | "fail" | "skip";

/**
 * What the hook checked, in its own order (price checks, then the range), with the values it saw, in bps from fair value.
 * The hook's verdict decides each row: approved means every check passed; refused means the checks before the
 * failing one passed, the failing one failed, and the ones after it were never reached.
 */
function checks(r: Result): { q: string; detail: string; state: State }[] {
  const s: Snap = r.snap;
  const m = DEMO_MANDATE;
  const n = s.navTick;
  const price = s.tick - n;
  const close = s.prevClose - n;
  const mem = s.ema - n;
  const under = s.bandHi - 1 - n;
  const over = n - s.bandLo;
  const off = price === 0 ? "at fair value" : `${Math.abs(price)} bps ${price > 0 ? "under" : "over"} fair value`;
  // the hook compares with the fractional memory; shown floored, a refusal can print as the limit itself
  const gap = Math.abs(close - mem);
  const gapText = r.reason === "EXEC_DEVIATION" && gap <= m.maxExecDeviationBps ? `more than ${m.maxExecDeviationBps}` : String(gap);
  // the range must reach past each of price, memory and fair value by the margin (the hook's bounds)
  const lo = Math.min(s.tick, s.ema, n) - m.activeMarginTicks;
  const hi = Math.max(s.tick, s.ema + 1, n) + m.activeMarginTicks;
  const left = (
    [
      ["the price", s.tick, s.tick],
      ["its memory", s.ema, s.ema + 1],
      ["fair value", n, n],
    ] as const
  )
    .filter(([, a, b]) => !(r.plan.tickLower <= a - m.activeMarginTicks && r.plan.tickUpper > b + m.activeMarginTicks))
    .map(([name]) => name);
  const covers = r.plan.tickLower <= lo && r.plan.tickUpper > hi;

  const rows: { key: string; q: string; detail: string }[] = [
    { key: "OUT_OF_BAND", q: "Is the price near fair value?", detail: `${off.charAt(0).toUpperCase()}${off.slice(1)}, allowed ${under} under and ${over} over` },
    { key: "EXEC_DEVIATION", q: "Has the price held?", detail: `${gapText} bps from its recent memory, allowed ${m.maxExecDeviationBps}` },
    { key: "INTRA_BLOCK", q: "Calm inside this block?", detail: `Moved ${Math.abs(price - close)} bps in this block, allowed ${m.maxIntraBlockBps}` },
    {
      key: "NOT_CONTAINED",
      q: "Does the range cover price, memory and fair value?",
      detail: covers ? "Yes" : left.length ? `No, ${left.join(" and ")} ${left.length === 1 ? "is" : "are"} left out` : "No",
    },
  ];
  if (r.approved) return rows.map((x) => ({ ...x, state: "pass" }));
  const at = rows.findIndex((x) => x.key === r.reason);
  if (at >= 0) return rows.map((x, i) => ({ ...x, state: i < at ? "pass" : i === at ? "fail" : "skip" }));
  // a rule outside these four: before them (a stale fair value) or after them (width, size, cooldown)
  const extra = { q: "Other rules", detail: REASON_PLAIN[r.reason as keyof typeof REASON_PLAIN] ?? String(r.reason), state: "fail" as State };
  return r.reason === "ORACLE_STALE" ? [extra, ...rows.map((x) => ({ ...x, state: "skip" as State }))] : [...rows.map((x) => ({ ...x, state: "pass" as State })), extra];
}

function Outcome({ r }: { r: Result }) {
  const rows = checks(r);
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.22, ease: EASE }}>
      <p className="text-sm text-muted">With the hook</p>
      <motion.p
        className={cn("font-display mt-1 flex items-center gap-3 text-5xl font-semibold", r.approved ? "text-ok" : "text-bad")}
        initial={r.approved ? { opacity: 0 } : { opacity: 0, scale: 1.1, filter: "blur(6px)" }}
        animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
        transition={{ type: "spring", duration: 0.5, bounce: r.approved ? 0 : 0.3 }}
        style={{ transformOrigin: "left center" }}
      >
        {r.approved ? <Check size={40} strokeWidth={3} /> : <X size={40} strokeWidth={3} />}
        {r.approved ? "Executed" : "Refused"}
      </motion.p>
      <p className="mt-2 text-[15px] leading-relaxed">{r.reason ? REASON_PLAIN[r.reason as keyof typeof REASON_PLAIN] : REASON_PLAIN.APPROVED}</p>
      <p className="mt-3 text-sm text-muted">
        Without the hook: <span className="font-medium text-fg">{r.twinExecuted ? "executed" : "not executed"}</span>
      </p>

      <p className="mt-6 text-sm font-medium">What the hook checked</p>
      <ul className="mt-2 divide-y divide-border">
        {rows.map((x) => (
          <li key={x.q} className={cn("flex gap-3 py-2.5", x.state === "skip" && "opacity-50")}>
            <span
              className={cn(
                "mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full",
                x.state === "pass" ? "bg-ok-bg text-ok" : x.state === "fail" ? "bg-bad-bg text-bad" : "bg-card text-muted",
              )}
              aria-label={x.state === "pass" ? "passed" : x.state === "fail" ? "failed" : "not checked"}
            >
              {x.state === "pass" ? <Check size={12} strokeWidth={3} /> : x.state === "fail" ? <X size={12} strokeWidth={3} /> : <Minus size={12} strokeWidth={3} />}
            </span>
            <span className="text-sm">
              <span className="font-medium">{x.q}</span>
              <span className="block text-muted">{x.state === "skip" ? "Not checked. The hook stops at the first broken rule." : x.detail}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-sm text-muted">
        Played as {r.calls} real transactions in this tab, in {Math.round(r.ms)} ms.
      </p>
    </motion.div>
  );
}
