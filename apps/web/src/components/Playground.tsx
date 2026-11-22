import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Check, Cpu, Loader2, X } from "lucide-react";
import type { Verdict as V } from "@adh/report-types.ts";
import { DEMO_MANDATE, REASON_PLAIN } from "@/lib/constants";
import { explain, plainCheck } from "@/lib/explain";
import { cn } from "@/lib/utils";
import type { Chain, World, WorldState } from "@/lib/playground/engine";
import type { Range, Result, Sample, Setup, Snap, When } from "@/lib/playground/scenario";

const EASE = [0.23, 1, 0.32, 1] as const;

const PRESETS: { name: string; hint: string; setup: Setup }[] = [
  { name: "Push, then rebalance", hint: "the classic: the price is pushed, the agent moves the next block", setup: { pushBps: 28, when: "next", range: "cover" } },
  { name: "Same-block sandwich", hint: "push and rebalance in one block", setup: { pushBps: 28, when: "same", range: "cover" } },
  { name: "The price held", hint: "same move, 30 minutes later", setup: { pushBps: 28, when: "30min", range: "cover" } },
  { name: "Past the band", hint: "40 bps, beyond the curator's limit", setup: { pushBps: 40, when: "next", range: "cover" } },
  { name: "Greedy range", hint: "centred on the price, NAV left out", setup: { pushBps: 28, when: "30min", range: "chase" } },
];

const WHEN: { v: When; label: string; hint: string }[] = [
  { v: "same", label: "Same block", hint: "a sandwich: push and rebalance in one block" },
  { v: "next", label: "Next block", hint: "right after the push, before anyone trades it back" },
  { v: "10min", label: "10 min later", hint: "the push holds: someone trades at that price every minute" },
  { v: "30min", label: "30 min later", hint: "the push holds: someone trades at that price every minute" },
];

const RANGES: { v: Range; label: string; hint: string }[] = [
  { v: "cover", label: "Careful", hint: "covers price, memory and NAV" },
  { v: "chase", label: "Greedy", hint: "30 bps around the price" },
];

interface Engine {
  world: World;
  state: WorldState;
  Chain: typeof Chain;
  play: typeof import("@/lib/playground/scenario").play;
  kb: { pm: number; hook: number };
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
  const size = (a: string) => ((Object.entries(state).find(([k]) => k.toLowerCase() === a.toLowerCase())?.[1].code.length ?? 2) - 2) / 2 / 1024;
  return { world, state, Chain: eng.Chain, play: scen.play, base, kb: { pm: size(world.poolManager), hook: size(world.enforceHook) } };
}

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

export default function Playground() {
  const [engine, setEngine] = useState<Engine>();
  const [loadError, setLoadError] = useState<string>();
  const [setup, setSetupRaw] = useState<Setup>(PRESETS[0].setup);
  const [running, setRunning] = useState(false);
  const [live, setLive] = useState<Sample>({ t: 0, tick: 0, ema: 0 });
  const [result, setResult] = useState<Result>();
  const [runError, setRunError] = useState<string>();
  const runId = useRef(0);
  // a result belongs to the dials that produced it: touching a dial clears it
  const setSetup = (s: Setup) => {
    setSetupRaw(s);
    setResult(undefined);
  };

  useEffect(() => {
    loadEngine().then(setEngine, (e) => setLoadError(String(e?.message ?? e)));
  }, []);

  const run = async (s: Setup) => {
    if (!engine || running) return;
    const id = ++runId.current;
    setSetupRaw(s);
    setRunning(true);
    setResult(undefined);
    setRunError(undefined);
    setLive({ t: 0, tick: 0, ema: 0 });
    try {
      const chain = await engine.Chain.create(engine.world, engine.state);
      const r = await engine.play(chain, engine.world, s, async (p) => {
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

  const shown = result ? { t: live.t, tick: result.snap.tick - result.snap.navTick, ema: result.snap.ema - result.snap.navTick } : live;
  const preset = PRESETS.find((p) => setup.pushBps === p.setup.pushBps && setup.when === p.setup.when && setup.range === p.setup.range);

  return (
    <div className="pb-8">
      <div className="mt-6 max-w-3xl">
        <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted">Playground</p>
        <h1 className="font-display mt-3 text-4xl font-semibold leading-[1.05] sm:text-5xl">Try to get a bad rebalance past the pool.</h1>
        <p className="mt-4 text-[16px] leading-relaxed text-muted">
          You play the attacker. Push the price away from fair value, then make an allocator move its liquidity onto it, and see whether the hook lets it
          through. Nothing is simulated: the real compiled contracts (Uniswap v4's PoolManager, the Substrate hook, its vaults) run in an EVM inside this tab.
        </p>
        <ol className="mt-4 flex flex-wrap gap-x-6 gap-y-1 text-sm">
          {["Pick a scenario, or set the three dials", "Press Rebalance", "Read the verdict and the ruler"].map((t, i) => (
            <li key={t} className="flex items-center gap-2">
              <span className="grid h-5 w-5 place-items-center rounded-full bg-fg text-[11px] font-semibold text-bg">{i + 1}</span>
              {t}
            </li>
          ))}
        </ol>
        <p className="mt-3 flex items-center gap-2 font-mono text-xs text-muted">
          <Cpu size={13} aria-hidden />
          {engine
            ? `PoolManager ${engine.kb.pm.toFixed(1)} KB · SubstrateMandateHook ${engine.kb.hook.toFixed(1)} KB of bytecode, loaded`
            : loadError
              ? `couldn't load the contracts: ${loadError}`
              : "loading the contracts…"}
        </p>
      </div>

      {/* presets: one click sets the dials and runs */}
      <p className="mt-8 text-xs text-muted">Scenarios: one click sets the dials and runs</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {PRESETS.map((p) => {
          const on = preset === p;
          return (
            <button
              key={p.name}
              onClick={() => run(p.setup)}
              disabled={!engine || running}
              title={p.hint}
              className={cn(
                "rounded-full border px-3.5 py-1.5 text-sm transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:opacity-50",
                on ? "border-fg bg-fg text-bg" : "border-border text-fg hover:border-fg",
              )}
            >
              {p.name}
            </button>
          );
        })}
      </div>

      <p className="mt-3 min-h-[1.5rem] text-sm text-muted">
        {preset ? (
          <>
            <span className="font-medium text-fg">{preset.name}</span> · {preset.hint}
          </>
        ) : (
          "Your own setup"
        )}
      </p>

      <div className="mt-3 overflow-hidden rounded-3xl border border-border bg-card">
        {/* the three dials */}
        <div className="grid gap-px bg-border md:grid-cols-[1.3fr_1fr_1fr_auto]">
          <Dial n="01" title="Push the price" help="How far the attacker moves the price from fair value (NAV).">
            <div className="flex items-baseline justify-between">
              <span className="font-display tabular text-3xl font-semibold text-signal">
                {setup.pushBps > 0 ? "+" : ""}
                {setup.pushBps}
                <span className="ml-1 text-base font-medium text-muted">bps</span>
              </span>
              <span className="text-xs text-muted">{setup.pushBps > 0 ? "sUSDe under NAV" : setup.pushBps < 0 ? "sUSDe over NAV" : "no push"}</span>
            </div>
            <input
              type="range"
              min={-20}
              max={50}
              value={setup.pushBps}
              onChange={(e) => setSetup({ ...setup, pushBps: Number(e.target.value) })}
              disabled={running}
              aria-label="Price push in basis points"
              className="pg-range mt-3 w-full"
              style={{ ["--fill" as string]: `${((setup.pushBps + 20) / 70) * 100}%` }}
            />
            <div className="mt-1 flex justify-between font-mono text-[10px] text-muted">
              <span>−20</span>
              <span>{engine ? `allowed band ${engine.base.bandLo - engine.base.navTick} to +${engine.base.bandHi - engine.base.navTick - 1}` : "allowed band"}</span>
              <span>+50</span>
            </div>
          </Dial>
          <Dial n="02" title="The allocator moves" help="When the allocator rebalances, after the push.">
            <Segmented options={WHEN.map((w) => ({ v: w.v, label: w.label }))} value={setup.when} onChange={(when) => setSetup({ ...setup, when })} disabled={running} />
            <p className="mt-2 text-xs text-muted">{WHEN.find((w) => w.v === setup.when)?.hint}</p>
          </Dial>
          <Dial n="03" title="With this range" help="Where the allocator puts its liquidity.">
            <Segmented options={RANGES.map((r) => ({ v: r.v, label: r.label }))} value={setup.range} onChange={(range) => setSetup({ ...setup, range })} disabled={running} />
            <p className="mt-2 text-xs text-muted">{RANGES.find((r) => r.v === setup.range)?.hint}</p>
          </Dial>
          <div className="flex items-center bg-card p-5">
            <button
              onClick={() => run(setup)}
              disabled={!engine || running}
              className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-fg px-6 py-3 text-sm font-semibold text-bg transition-transform duration-150 ease-[var(--ease-out)] hover:scale-[1.02] active:scale-[0.97] disabled:opacity-50 md:w-auto"
            >
              {running ? <Loader2 size={16} className="animate-spin" /> : <ArrowRight size={16} />}
              {running ? "Running" : "Rebalance"}
            </button>
          </div>
        </div>

        {/* the instrument: where the price, the hook's memory of it and the proposed range sit against NAV */}
        <div className="border-t border-border px-4 pb-2 pt-6 sm:px-8">
          <Ruler price={running || result ? shown.tick : setup.pushBps} ghost={!running && !result} memory={shown.ema} t={shown.t} result={result} running={running} base={engine?.base} />
        </div>

        {/* the verdict */}
        <div className="min-h-[190px] border-t border-border p-6 sm:p-8">
          <AnimatePresence mode="wait" initial={false}>
            {runError ? (
              <motion.p key="err" className="text-sm text-bad" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                The EVM stopped: {runError}
              </motion.p>
            ) : result ? (
              <Outcome key={`${result.ms}:${result.calls}`} r={result} />
            ) : (
              <motion.p key="idle" className="max-w-xl text-[15px] text-muted" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                {running ? "Mining blocks…" : "Pick a scenario above, or set the three dials and press Rebalance."}
              </motion.p>
            )}
          </AnimatePresence>
        </div>
      </div>
      <p className="mt-4 text-xs text-muted">
        Same world and the same calls as <span className="font-mono">contracts/test/unit/Playground.t.sol</span>, which pins every scenario's verdict; a Node
        test runs this page's EVM against those pins.
      </p>
    </div>
  );
}

function Dial({ n, title, help, children }: { n: string; title: string; help: string; children: React.ReactNode }) {
  return (
    <div className="bg-card p-5">
      <p className="flex items-baseline gap-2 text-sm font-medium">
        <span className="font-mono text-xs text-muted">{n}</span>
        {title}
      </p>
      <p className="mt-0.5 text-xs text-muted">{help}</p>
      <div className="mt-3">{children}</div>
    </div>
  );
}

function Segmented<T extends string>({ options, value, onChange, disabled }: { options: { v: T; label: string }[]; value: T; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup">
      {options.map((o) => (
        <button
          key={o.v}
          role="radio"
          aria-checked={value === o.v}
          disabled={disabled}
          onClick={() => onChange(o.v)}
          className={cn(
            "rounded-lg border px-2.5 py-1.5 text-sm transition-colors duration-150 disabled:opacity-50",
            value === o.v ? "border-fg bg-fg text-bg" : "border-border hover:border-fg",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ the ruler */

const LO = -20;
const HI = 50;
const W = 1000;
const PAD = 24;
const x = (v: number) => PAD + ((Math.min(HI, Math.max(LO, v)) - LO) / (HI - LO)) * (W - 2 * PAD);
const SPRING = { type: "spring", duration: 0.45, bounce: 0.15 } as const;

function Ruler({ price, memory, ghost, t, result, running, base }: { price: number; memory: number; ghost: boolean; t: number; result?: Result; running: boolean; base?: Snap }) {
  // the band as the hook holds it: [bandLo, bandHi) in ticks, drawn up to the last tick inside
  const band = result?.snap ?? base;
  const bandLo = band ? band.bandLo - band.navTick : -DEMO_MANDATE.premiumTolBps;
  const bandHi = band ? band.bandHi - band.navTick - 1 : DEMO_MANDATE.maxDiscountBps - 1;
  const plan = result && { lo: result.plan.tickLower - result.snap.navTick, hi: result.plan.tickUpper - result.snap.navTick };
  // the two numbers the failing check actually compared: last close vs memory, or price vs last close
  const n = result?.snap.navTick ?? 0;
  const gap =
    result?.reason === "EXEC_DEVIATION"
      ? { a: result.snap.ema - n, b: result.snap.prevClose - n, limit: DEMO_MANDATE.maxExecDeviationBps }
      : result?.reason === "INTRA_BLOCK"
        ? { a: result.snap.prevClose - n, b: result.snap.tick - n, limit: DEMO_MANDATE.maxIntraBlockBps }
        : undefined;
  const verdictColor = result ? (result.approved ? "var(--ok)" : "var(--bad)") : "var(--muted)";
  const mins = Math.round(t / 60);
  return (
    <div>
      <div className="flex items-center justify-between font-mono text-[11px] text-muted">
        <span>bps from NAV · right = sUSDe cheaper</span>
        <span className={cn("tabular transition-opacity", running || result ? "opacity-100" : "opacity-0")}>
          {t < 60 ? `t + ${t} s` : `t + ${mins} min`}
        </span>
      </div>
      <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <svg viewBox={`0 0 ${W} 200`} className="mt-2 w-full min-w-[620px]" role="img" aria-label={`price ${price} bps, price memory ${memory} bps from NAV`}>
        {/* the curator's band */}
        <rect x={x(bandLo)} y={78} width={x(bandHi) - x(bandLo)} height={56} fill="var(--card-2)" />
        <line x1={x(bandLo)} x2={x(bandLo)} y1={78} y2={134} stroke="var(--border)" />
        <line x1={x(bandHi)} x2={x(bandHi)} y1={78} y2={134} stroke="var(--border)" />
        <text x={x(bandLo) + 8} y={94} className="fill-[var(--muted)] font-mono text-[11px]">
          allowed band
        </text>
        {/* axis */}
        <line x1={PAD} x2={W - PAD} y1={134} y2={134} stroke="var(--fg)" strokeWidth={1} />
        {Array.from({ length: (HI - LO) / 5 + 1 }, (_, i) => LO + i * 5).map((v) => (
          <g key={v}>
            <line x1={x(v)} x2={x(v)} y1={134} y2={v % 10 === 0 ? 142 : 138} stroke="var(--fg)" />
            {v % 10 === 0 && (
              <text x={x(v)} y={158} textAnchor="middle" className="fill-[var(--muted)] font-mono text-[11px]">
                {v === 0 ? "NAV" : v > 0 ? `+${v}` : v}
              </text>
            )}
          </g>
        ))}
        <line x1={x(0)} x2={x(0)} y1={60} y2={134} stroke="var(--fg)" strokeDasharray="2 3" />

        {/* the allocator's proposed range */}
        <AnimatePresence>
          {plan && (
            <motion.g key="plan" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.25, ease: EASE }}>
              <line x1={x(plan.lo)} x2={x(plan.hi)} y1={34} y2={34} stroke={verdictColor} strokeWidth={3} />
              <line x1={x(plan.lo)} x2={x(plan.lo)} y1={26} y2={42} stroke={verdictColor} strokeWidth={3} />
              <line x1={x(plan.hi)} x2={x(plan.hi)} y1={26} y2={42} stroke={verdictColor} strokeWidth={3} />
              <text x={(x(plan.lo) + x(plan.hi)) / 2} y={18} textAnchor="middle" className="font-mono text-[11px]" fill={verdictColor}>
                proposed range [{plan.lo}, {plan.hi})
              </text>
            </motion.g>
          )}
        </AnimatePresence>

        {/* the gap the hook refuses */}
        {gap && (
          <motion.g initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.25 }}>
            <line x1={x(gap.a)} x2={x(gap.b)} y1={182} y2={182} stroke="var(--bad)" strokeWidth={2} />
            <line x1={x(gap.a)} x2={x(gap.a)} y1={176} y2={188} stroke="var(--bad)" strokeWidth={2} />
            <line x1={x(gap.b)} x2={x(gap.b)} y1={176} y2={188} stroke="var(--bad)" strokeWidth={2} />
            <text x={(x(gap.a) + x(gap.b)) / 2} y={198} textAnchor="middle" className="font-mono text-[11px]" fill="var(--bad)">
              {result?.reason === "INTRA_BLOCK" ? "moved in this block" : "last close vs memory"}: {Math.abs(gap.b - gap.a)} bps · limit {gap.limit}
            </text>
          </motion.g>
        )}

        {/* the hook's memory of the price */}
        <motion.g animate={{ x: x(memory) }} initial={false} transition={SPRING}>
          <circle cx={0} cy={106} r={9} fill="var(--card)" stroke="var(--fg)" strokeWidth={2} />
          <text x={0} y={128} textAnchor="middle" className="fill-[var(--fg)] font-mono text-[11px]">
            memory {memory > 0 ? "+" : ""}
            {memory}
          </text>
        </motion.g>

        {/* the price */}
        <motion.g animate={{ x: x(price) }} initial={false} transition={SPRING} opacity={ghost ? 0.45 : 1}>
          <line x1={0} x2={0} y1={56} y2={134} stroke="var(--signal)" strokeWidth={3} strokeDasharray={ghost ? "4 4" : undefined} />
          <path d="M -8 48 L 8 48 L 0 60 Z" fill="var(--signal)" />
          <text x={0} y={42 + (plan ? 120 : 0)} dy={plan ? 0 : 0} textAnchor="middle" className="font-mono text-[11px] font-semibold" fill="var(--signal)">
            {plan ? "" : `price ${price > 0 ? "+" : ""}${price}`}
          </text>
        </motion.g>
      </svg>
      </div>
      <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-muted" aria-hidden>
        <span className="inline-flex items-center gap-1.5">
          <svg width="12" height="12" viewBox="0 0 12 12"><path d="M1 1 L11 1 L6 10 Z" fill="var(--signal)" /></svg> price
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="12" height="12" viewBox="0 0 12 12"><circle cx="6" cy="6" r="4.5" fill="var(--card)" stroke="var(--fg)" strokeWidth="1.5" /></svg> the hook's memory of the price
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-5 rounded-sm bg-card-2 ring-1 ring-border" /> allowed band around NAV
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="20" height="12" viewBox="0 0 20 12"><path d="M1 2 V10 M1 6 H19 M19 2 V10" stroke="currentColor" strokeWidth="2" fill="none" /></svg> the range the allocator proposes
        </span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ the verdict */

function Outcome({ r }: { r: Result }) {
  // in bps from NAV, like the ruler (the checks only compare differences, so shifting changes nothing)
  const n = r.snap.navTick;
  const v = {
    approved: r.approved,
    reason: r.reason,
    tick: r.snap.tick - n,
    prevClose: r.snap.prevClose - n,
    ema: r.snap.ema - n,
    navTick: 0,
    bandLo: r.snap.bandLo - n,
    bandHi: r.snap.bandHi - n,
    range: { tickLower: r.plan.tickLower - n, tickUpper: r.plan.tickUpper - n, liquidity: "0" },
  } as unknown as V;
  const deciding = r.approved ? undefined : explain(v, DEMO_MANDATE).find((c) => !c.ok);
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.22, ease: EASE }}>
      <div className="grid gap-6 md:grid-cols-[1fr_auto]">
        <div>
          <motion.p
            className={cn("font-display flex items-center gap-3 text-5xl font-semibold sm:text-6xl", r.approved ? "text-ok" : "text-bad")}
            initial={r.approved ? { opacity: 0 } : { opacity: 0, scale: 1.12, filter: "blur(6px)" }}
            animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
            transition={{ type: "spring", duration: 0.5, bounce: r.approved ? 0 : 0.3 }}
            style={{ transformOrigin: "left center" }}
          >
            {r.approved ? <Check size={44} strokeWidth={3} /> : <X size={44} strokeWidth={3} />}
            {r.approved ? "Approved" : "Rejected"}
          </motion.p>
          <p className="mt-3 max-w-2xl text-[17px] leading-relaxed">{r.reason ? REASON_PLAIN[r.reason as keyof typeof REASON_PLAIN] : REASON_PLAIN.APPROVED}</p>
          {deciding && (
            <p className="mt-2 text-sm text-muted">
              Rule broken: {plainCheck(v, DEMO_MANDATE)} <span className="ml-1 font-mono text-[11px] text-bad">{r.reason}</span>
              <span className="mt-1 block font-mono text-xs opacity-70">{deciding.line}</span>
            </p>
          )}
        </div>
        <div className="md:text-right">
          <p className="text-xs text-muted">The twin pool, without the hook</p>
          <p className={cn("font-display mt-1 text-2xl font-semibold", r.twinExecuted ? "" : "text-muted")}>{r.twinExecuted ? "Executed it" : "Didn't execute"}</p>
          <p className="mt-1 text-xs text-muted">same range, no mandate</p>
        </div>
      </div>
      <p className="mt-6 border-t border-border pt-4 font-mono text-[11px] text-muted">
        {r.calls} transactions · {(Number(r.gas) / 1e6).toFixed(1)}M gas · {Math.round(r.ms)} ms, executed by the EVM in this tab
      </p>
    </motion.div>
  );
}
