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
import { Evidence } from "@/components/Evidence";
import { Docs } from "@/components/Docs";
import { Overview } from "@/components/Overview";
import { Certificate } from "@/components/Certificate";
import { IconButton } from "@/components/IconButton";
import { OnTestnet } from "@/components/OnTestnet";
import { Logo, Splash } from "@/components/Splash";
import { Term } from "@/components/Term";

// the playground carries an EVM: its own chunk, loaded only when opened
const Playground = lazy(() => import("@/components/Playground"));

type View = "overview" | "demo" | "play" | "evidence" | "live" | "docs";
const VIEWS: { v: View; label: string }[] = [
  { v: "overview", label: "Overview" },
  { v: "demo", label: "Demo" },
  { v: "play", label: "Playground" },
  { v: "evidence", label: "Evidence" },
  { v: "live", label: "Live" },
  { v: "docs", label: "Docs" },
];
const viewOf = (): View => {
  const q = new URLSearchParams(window.location.search);
  const v = q.get("view");
  // links shared before these views existed keep working: the old replay (?step=, ?stage=, ?live=, ?cert=) is the demo,
  // the old testnet tab is Live
  if (window.location.hash === "#testnet" || v === "testnet") return "live";
  if (v === "replay") return "demo";
  if (v === "demo" || v === "play" || v === "evidence" || v === "live" || v === "docs") return v;
  if (q.has("step") || q.has("stage") || q.has("live") || q.has("cert")) return "demo";
  return "overview";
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
    window.history.pushState(null, "", hrefWith({ view: v === "overview" ? null : v, cert: null, stage: null, step: null }));
    setView(v);
    if (v !== "demo") setStage(false);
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
  const status = rec ? `${live ? "Live" : "Replay"} on ${chainName(rec.meta.chainId)}${synthetic ? ", illustrative data" : ""}` : "";

  // splash progress: the recorded run, then the report recomputed from its logs (other views need neither)
  const loaded = view !== "demo" && !cert ? true : !!model || !!error;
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
            <nav className="-mx-1 ml-0 flex min-w-0 gap-0.5 overflow-x-auto px-1 sm:ml-6 sm:gap-1 [scrollbar-width:none]" aria-label="Views">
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
          <span className="ml-auto hidden text-sm text-muted lg:inline" title={synthetic ? "No recorded run at /recordings/demo.json. Run `make demo` to record one." : undefined}>
            {view === "demo" ? status : ""}
          </span>
          <div className="ml-auto flex items-center lg:ml-2">
            {!cert && view === "demo" && (
              <IconButton label={stage ? "Exit stage view" : "Stage view"} onClick={() => setStage((v) => !v)}>
                {stage ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
              </IconButton>
            )}
            <IconButton label={theme === "dark" ? "Light theme" : "Dark theme"} onClick={toggleTheme}>
              {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
            </IconButton>
          </div>
        </header>

        {!cert && view === "overview" ? (
          <Overview go={go} />
        ) : !cert && view === "play" ? (
          <Suspense fallback={<div className="grid h-[60vh] place-items-center text-sm text-muted">Loading the playground…</div>}>
            <Playground />
          </Suspense>
        ) : !cert && view === "evidence" ? (
          <Evidence />
        ) : !cert && view === "docs" ? (
          <Docs />
        ) : !cert && view === "live" ? (
          <div className="mt-6">
            <h1 className="font-display max-w-3xl text-4xl font-semibold leading-[1.05] sm:text-5xl">Live on testnet</h1>
            <p className="mb-10 mt-4 max-w-2xl text-[16px] leading-relaxed text-muted">
              The same contracts on public testnets: the pools on Unichain Sepolia, the fair value posted on Ethereum Sepolia, Reactive Network in between. The
              numbers are read from the chain as you look, and every claim links to a transaction you can open.
            </p>
            <OnTestnet onDocs={() => go("docs")} />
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
                <div className="mb-8 mt-6 max-w-3xl">
                  <h1 className="font-display text-4xl font-semibold leading-[1.05] sm:text-5xl">The demo, step by step</h1>
                  <p className="mt-4 text-[16px] leading-relaxed text-muted">
                    {live
                      ? "The local chain, as it happens."
                      : `A recorded run${model.rec.meta.chainId === 1 ? " on a copy of Ethereum mainnet with real sUSDe and USDe" : ""}${synthetic ? " (illustrative data)" : ""}, with three allocators, two attacks and ${model.rec.frames.length} steps.`}{" "}
                    Every move goes to the protected pool and to its unprotected <Term k="twin">twin</Term>. Press play, or jump to a chapter.
                  </p>
                </div>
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
            {!stage && (
              <footer className="mt-12 text-sm text-muted">
                Every number here is recomputed from on-chain logs and recorded holdings.
                <span className="sm:hidden"> {status}.</span>
              </footer>
            )}
          </main>
        )}
      </div>
    </MotionConfig>
  );
}
