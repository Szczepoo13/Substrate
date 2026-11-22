import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import { MotionConfig, motion } from "motion/react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Maximize2, Minimize2, Moon, Sun } from "lucide-react";
import { JsonLogSource } from "@adh/logsource.ts";
import type { Recording } from "@adh/types.ts";
import { computeReport } from "@/lib/report";
import { isLiveMode, loadRecording } from "@/lib/data";
import { useLiveRecording } from "@/lib/live";
import { buildModel, hrefWith, markersOf } from "@/lib/view";
import { chainName } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Timeline } from "@/components/Timeline";
import { StoryChart } from "@/components/StoryChart";
import { Verdict } from "@/components/Verdict";
import { Saved } from "@/components/Saved";
import { Details } from "@/components/Details";
import { Sweep } from "@/components/Sweep";
import { Studies } from "@/components/Studies";
import { Certificate } from "@/components/Certificate";
import { IconButton } from "@/components/IconButton";
import { OnTestnet } from "@/components/OnTestnet";
import { Logo, Splash } from "@/components/Splash";
import { Term } from "@/components/Term";

// the playground carries an EVM: its own chunk, loaded only when opened
const Playground = lazy(() => import("@/components/Playground"));

type View = "replay" | "play" | "testnet";
const VIEWS: { v: View; label: string }[] = [
  { v: "replay", label: "Replay" },
  { v: "play", label: "Playground" },
  { v: "testnet", label: "On testnet" },
];
const viewOf = (): View => {
  const v = new URLSearchParams(window.location.search).get("view");
  if (window.location.hash === "#testnet") return "testnet"; // links shared before the views existed
  return v === "play" || v === "testnet" ? v : "replay";
};

type Theme = "light" | "dark";

function useTheme(): [Theme, () => void] {
  const initial = (): Theme => {
    try {
      const q = new URLSearchParams(window.location.search).get("theme");
      if (q === "light" || q === "dark") return q;
      const s = localStorage.getItem("substrate-theme-v2");
      if (s === "light" || s === "dark") return s;
    } catch {
      // storage unavailable
    }
    return "light"; // white paper by default; dark only on request
  };
  const [theme, setTheme] = useState<Theme>(initial);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("substrate-theme-v2", theme);
    } catch {
      // ignore
    }
  }, [theme]);
  return [theme, () => setTheme((t) => (t === "dark" ? "light" : "dark"))];
}

function param(name: string): string | null {
  return new URLSearchParams(window.location.search).get(name);
}

const HOW = [
  { t: "An attacker pushes the price", d: <>away from sUSDe's fair value (<Term k="nav">NAV</Term>), for a single block.</> },
  { t: "An allocator rebalances onto it", d: <>a bot or an AI agent moves the vault's liquidity to the pushed price.</> },
  {
    t: "The hook refuses it",
    d: (
      <>
        the move breaks the curator's <Term k="mandate">mandate</Term>. An identical <Term k="twin">twin pool</Term> without the hook executes it, so you see
        what it would have cost.
      </>
    ),
  },
];

/** What this is, in three steps, and how to read the page below. */
function Intro({ onPlay, onTestnet, what }: { onPlay: () => void; onTestnet: () => void; what: string }) {
  const link = "inline-flex items-center gap-1 font-medium text-fg underline decoration-border underline-offset-4 transition-colors duration-150 hover:decoration-fg";
  return (
    <div className="mb-10 mt-4">
      <h1 className="font-display max-w-3xl text-3xl font-semibold leading-tight sm:text-4xl">A Uniswap pool that refuses bad liquidity moves.</h1>
      <p className="mt-3 max-w-2xl text-[16px] leading-relaxed text-muted">
        Substrate is a Uniswap v4 hook. A token project (the curator) writes the rules; whoever manages the liquidity, a market maker, a bot or an AI agent,
        can only move it within them.
      </p>
      <ol className="mt-6 grid gap-3 sm:grid-cols-3">
        {HOW.map((s, i) => (
          <li key={s.t} className="rounded-2xl bg-card-2 p-4">
            <span className="grid h-6 w-6 place-items-center rounded-full bg-fg text-xs font-semibold text-bg">{i + 1}</span>
            <p className="mt-3 font-medium">{s.t}</p>
            <p className="mt-1 text-sm leading-relaxed text-muted">{s.d}</p>
          </li>
        ))}
      </ol>
      <p className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-muted">
        <span>{what}</span>
        <button onClick={onPlay} className={link}>
          Try it yourself <ArrowRight size={14} />
        </button>
        <button onClick={onTestnet} className={link}>
          See it live on testnet <ArrowRight size={14} />
        </button>
      </p>
    </div>
  );
}

/** One-time entrance on page load. Never replays on data updates. */
function Reveal({ i, children, className }: { i: number; children: ReactNode; className?: string }) {
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 8, filter: "blur(4px)" }}
      animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
      transition={{ type: "spring", duration: 0.5, bounce: 0, delay: 0.05 * i }}
    >
      {children}
    </motion.div>
  );
}

export default function App() {
  const live = isLiveMode();
  // ?stage=1: Demo Day projector view (story only, bigger type, autoplay)
  const [stage, setStage] = useState(() => param("stage") === "1");
  // ?cert=<allocator address | vault | label>: printable allocator record
  const cert = param("cert");
  const [theme, toggleTheme] = useTheme();
  const [view, setView] = useState<View>(viewOf);
  useEffect(() => {
    const onPop = () => setView(viewOf());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const go = (v: View) => {
    window.history.pushState(null, "", hrefWith({ view: v === "replay" ? null : v, cert: null, stage: null }));
    setView(v);
    if (v !== "replay") setStage(false);
    window.scrollTo({ top: 0 });
  };

  const replayQ = useQuery({ queryKey: ["recording"], queryFn: loadRecording, enabled: !live, staleTime: Infinity });
  const liveQ = useLiveRecording(live);
  const rec: Recording | undefined = live ? liveQ.data : replayQ.data?.rec;
  const synthetic = !live && !!replayQ.data?.synthetic;

  const reportQ = useQuery({
    queryKey: ["report", rec?.frames.length, rec?.frames.at(-1)?.blockNumber, rec?.logs.length, rec?.meta.createdAt],
    enabled: !!rec,
    queryFn: () => computeReport(new JsonLogSource(rec!), rec!.meta, rec!.frames),
    placeholderData: (prev) => prev,
  });

  const model = useMemo(() => (rec && reportQ.data ? buildModel(rec, reportQ.data) : undefined), [rec, reportQ.data]);
  const markers = useMemo(() => (model ? markersOf(model) : []), [model]);
  const rejectedAt = useMemo(() => markers.filter((m) => m.kind === "rejected").map((m) => m.idx), [markers]);

  // ?step=N (or ?step=end) opens the replay at a given frame, handy for screenshots and the video
  const [idx, setIdx] = useState(() => {
    const p = param("step");
    return p === "end" ? Number.MAX_SAFE_INTEGER : Math.max(0, Number(p ?? 0) || 0);
  });
  const [playing, setPlaying] = useState(() => param("stage") === "1" || (param("step") === null && param("live") !== "1"));
  const [speed, setSpeed] = useState(1);
  const n = rec?.frames.length ?? 0;
  useEffect(() => {
    if (live && n) setIdx(n - 1);
    else if (n && idx > n - 1) setIdx(n - 1);
  }, [live, n, idx]);
  const at = Math.min(idx, Math.max(0, n - 1));

  const error = (live ? liveQ.error : replayQ.error) ?? reportQ.error;
  const status = rec ? `${live ? "Live" : "Replay"} · ${chainName(rec.meta.chainId)}${synthetic ? " · illustrative data" : ""}` : "";

  // splash progress: the recorded run, then the report recomputed from its logs (other views need neither)
  const loaded = view !== "replay" || !!cert ? true : !!model || !!error;
  const progress = live ? (rec ? 70 : 25) : replayQ.isSuccess ? (reportQ.isSuccess ? 100 : 70) : 30;

  return (
    <MotionConfig reducedMotion="user">
      <Splash target={progress} done={loaded} />
      <div className={cn("mx-auto max-w-[1180px] px-4 pb-12 sm:px-8", stage && "stage max-w-[1400px]")}>
        <header className="flex h-16 items-center gap-3">
          <a href={hrefWith({ cert: null })} className="flex items-center gap-2 text-fg">
            <Logo />
            <span className="font-display text-lg font-semibold">Substrate</span>
          </a>
          {!cert && (
            <nav className="ml-1 flex gap-0.5 sm:ml-6 sm:gap-1" aria-label="Views">
              {VIEWS.map((x) => (
                <button
                  key={x.v}
                  onClick={() => go(x.v)}
                  aria-current={view === x.v ? "page" : undefined}
                  className={cn(
                    "relative whitespace-nowrap rounded-full px-2.5 py-1.5 text-sm transition-colors duration-150 sm:px-3",
                    view === x.v ? "text-fg" : "text-muted hover:text-fg",
                  )}
                >
                  {view === x.v && (
                    <motion.span layoutId="view-pill" className="absolute inset-0 rounded-full bg-card-2" transition={{ type: "spring", duration: 0.3, bounce: 0 }} />
                  )}
                  <span className="relative">{x.label}</span>
                </button>
              ))}
            </nav>
          )}
          <span className="ml-auto hidden text-xs text-muted lg:inline" title={synthetic ? "No recorded run at /recordings/demo.json; run `make demo` to record one." : undefined}>
            {view === "replay" ? status : ""}
          </span>
          <div className="ml-auto flex items-center lg:ml-2">
            {!cert && view === "replay" && (
              <IconButton label={stage ? "Exit stage view" : "Stage view"} onClick={() => setStage((v) => !v)}>
                {stage ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
              </IconButton>
            )}
            <IconButton label={theme === "dark" ? "Light theme" : "Dark theme"} onClick={toggleTheme}>
              {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
            </IconButton>
          </div>
        </header>

        {!cert && view === "play" ? (
          <Suspense fallback={<div className="grid h-[60vh] place-items-center text-sm text-muted">Loading the playground…</div>}>
            <Playground />
          </Suspense>
        ) : !cert && view === "testnet" ? (
          <div className="mt-6">
            <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted">On testnet</p>
            <h1 className="font-display mt-3 max-w-3xl text-4xl font-semibold leading-[1.05] sm:text-5xl">Running on three chains, right now.</h1>
            <p className="mb-10 mt-4 max-w-2xl text-[16px] leading-relaxed text-muted">
              The same contracts, deployed on public testnets: the pools on Unichain Sepolia, the NAV source on Ethereum Sepolia, Reactive Network in between.
              The numbers below are read from the chain as you look, and every claim links to a transaction you can open.
            </p>
            <OnTestnet />
          </div>
        ) : error ? (
          <div className="mt-6 rounded-2xl bg-bad-bg p-4 text-sm text-bad">
            {live ? "Live mode couldn't read the chain: " : "Couldn't load the run: "}
            {String((error as Error).message ?? error)}
            {live && <div className="mt-1 text-muted">Is anvil running (`make fork`) and deployed (`make deploy`)? RPC: {import.meta.env.VITE_RPC_URL ?? "http://127.0.0.1:8545"}</div>}
          </div>
        ) : !model ? (
          <div className="grid h-[60vh] place-items-center text-sm text-muted">{live ? "Connecting to the chain…" : "Loading the run…"}</div>
        ) : cert ? (
          <Certificate model={model} who={cert} />
        ) : (
          <main>
            {!stage && (
              <Reveal i={0}>
                <Intro
                  onPlay={() => go("play")}
                  onTestnet={() => go("testnet")}
                  what={
                    live
                      ? "Below: the local chain, as it happens."
                      : `Below: a recorded run, ${model.rec.frames.length} steps${model.rec.meta.chainId === 1 ? " on a copy of Ethereum mainnet" : ""}${synthetic ? " (illustrative data)" : ""}. Press play, or jump to a chapter.`
                  }
                />
              </Reveal>
            )}
            <Reveal i={1}>
              <Timeline frames={model.rec.frames} idx={at} setIdx={setIdx} playing={playing} setPlaying={setPlaying} speed={speed} setSpeed={setSpeed} live={live} markers={markers} />
            </Reveal>
            <Reveal i={2}>
              <div className="mt-6 grid overflow-hidden rounded-3xl bg-card shadow-[var(--shadow-card)] lg:grid-cols-[minmax(0,1fr)_340px]">
                <div className="min-w-0 p-5 sm:p-6">
                  <StoryChart model={model} idx={at} rejectedAt={rejectedAt} tall={stage} />
                </div>
                <div className="flex flex-col gap-8 border-t border-border p-5 sm:p-6 lg:border-l lg:border-t-0">
                  <Verdict model={model} idx={at} />
                  <div className="h-px bg-border" />
                  <Saved model={model} idx={at} />
                </div>
              </div>
            </Reveal>
            {!stage && (
              <Reveal i={3} className="mt-12">
                <Details model={model} idx={at} />
              </Reveal>
            )}
            {!stage && <Sweep />}
            {!stage && <Studies />}
            {!stage && (
              <footer className="mt-12 text-xs text-muted">
                Every number here is recomputed from on-chain logs and recorded holdings.
                <span className="sm:hidden"> {status}</span>
              </footer>
            )}
          </main>
        )}
      </div>
    </MotionConfig>
  );
}
