import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { JsonLogSource } from "@adh/logsource.ts";
import type { Recording } from "@adh/types.ts";
import { computeReport, REPORT_SOURCE } from "@/lib/report";
import { isLiveMode, loadRecording } from "@/lib/data";
import { useLiveRecording } from "@/lib/live";
import { buildModel, hrefWith } from "@/lib/view";
import { chainName } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tip, TipProvider } from "@/components/ui/tooltip";
import { PriceChart } from "@/components/PriceChart";
import { VerdictCard } from "@/components/VerdictCard";
import { BlockedCounter } from "@/components/BlockedCounter";
import { Leaderboard, MigratePanel } from "@/components/Leaderboard";
import { Receipts } from "@/components/Receipts";
import { AgentPanel } from "@/components/AgentPanel";
import { ReactivePanel } from "@/components/ReactivePanel";
import { ReplayControls } from "@/components/ReplayControls";
import { Certificate } from "@/components/Certificate";

type Theme = "light" | "dark";

function useTheme(): [Theme, () => void] {
  const initial = (): Theme => {
    try {
      const q = new URLSearchParams(window.location.search).get("theme");
      if (q === "light" || q === "dark") return q;
      const s = localStorage.getItem("substrate-theme");
      if (s === "light" || s === "dark") return s;
    } catch {
      // storage unavailable
    }
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  };
  const [theme, setTheme] = useState<Theme>(initial);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("substrate-theme", theme);
    } catch {
      // ignore
    }
  }, [theme]);
  return [theme, () => setTheme((t) => (t === "dark" ? "light" : "dark"))];
}

function param(name: string): string | null {
  return new URLSearchParams(window.location.search).get(name);
}

export default function App() {
  const live = isLiveMode();
  // ?stage=1: Demo Day projector view (timeline, chart, verdict, $ blocked only; big type; autoplay)
  const [stage, setStage] = useState(() => param("stage") === "1");
  // ?cert=<allocator address | vault | label>: printable allocator record
  const cert = param("cert");
  const [theme, toggleTheme] = useTheme();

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

  // ?step=N (or ?step=end) opens the replay at a given frame, handy for screenshots and the video
  const [idx, setIdx] = useState(() => {
    const p = new URLSearchParams(window.location.search).get("step");
    return p === "end" ? Number.MAX_SAFE_INTEGER : Math.max(0, Number(p ?? 0) || 0);
  });
  const [playing, setPlaying] = useState(() => param("stage") === "1");
  const [speed, setSpeed] = useState(1);
  const n = rec?.frames.length ?? 0;
  useEffect(() => {
    if (live && n) setIdx(n - 1);
    else if (n && idx > n - 1) setIdx(n - 1);
  }, [live, n, idx]);
  const at = Math.min(idx, Math.max(0, n - 1));

  const error = (live ? liveQ.error : replayQ.error) ?? reportQ.error;

  return (
    <TipProvider>
      <div className="mx-auto max-w-[1440px] px-4 py-5 sm:px-6">
        <header className="mb-4 flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-3">
            <div className="grid h-9 w-9 place-items-center rounded-lg bg-ok text-lg font-black text-white" aria-hidden>
              ✓
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight sm:text-xl">Substrate Mandate Hook</h1>
              <p className="text-xs text-muted">Uniswap v4 hook that checks every LP rebalance against the curator's mandate</p>
            </div>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Badge tone={live ? "ok" : "accent"}>{live ? "LIVE" : "REPLAY"}</Badge>
            {rec && <Badge>{chainName(rec.meta.chainId)}</Badge>}
            {synthetic && (
              <Tip content="No recorded run found at /recordings/demo.json, so this is an illustrative fixture (apps/web/src/dev). Run `make demo` to record a real run.">
                <span>
                  <Badge tone="warn">⚠ synthetic data</Badge>
                </span>
              </Tip>
            )}
            {rec && !synthetic && !live && <Badge>scenario: {rec.meta.scenario}</Badge>}
            <Tip content={`KPIs computed by ${REPORT_SOURCE}`}>
              <span>
                <Badge>KPIs from logs</Badge>
              </span>
            </Tip>
            {!cert && (
              <Button size="sm" variant="ghost" onClick={() => setStage((v) => !v)} aria-label="Toggle stage mode">
                {stage ? "▣ Full view" : "▶ Stage"}
              </Button>
            )}
            {cert && (
              <a className="text-xs underline" href={hrefWith({ cert: null })}>
                ← dashboard
              </a>
            )}
            <Button size="sm" variant="ghost" onClick={toggleTheme} aria-label="Toggle theme">
              {theme === "dark" ? "☀ Light" : "☾ Dark"}
            </Button>
          </div>
        </header>

        {error ? (
          <div className="rounded-xl border border-bad bg-bad-bg p-4 text-sm text-bad">
            {live ? "Live mode couldn't read the chain: " : "Couldn't load the run: "}
            {String((error as Error).message ?? error)}
            {live && <div className="mt-1 text-muted">Is anvil running (`make fork`) and deployed (`make deploy`)? RPC: {import.meta.env.VITE_RPC_URL ?? "http://127.0.0.1:8545"}</div>}
          </div>
        ) : !model ? (
          <div className="grid h-[60vh] place-items-center text-sm text-muted">{live ? "Connecting to the chain…" : "Loading the recorded run…"}</div>
        ) : cert ? (
          <Certificate model={model} who={cert} />
        ) : stage ? (
          <main className="stage space-y-5">
            <ReplayControls frames={model.rec.frames} idx={at} setIdx={setIdx} playing={playing} setPlaying={setPlaying} speed={speed} setSpeed={setSpeed} live={live} />
            <div className="grid gap-5 lg:grid-cols-5">
              <div className="min-w-0 lg:col-span-3">
                <PriceChart model={model} idx={at} />
              </div>
              <div className="min-w-0 space-y-5 lg:col-span-2">
                <VerdictCard model={model} idx={at} />
                <BlockedCounter model={model} idx={at} />
              </div>
            </div>
          </main>
        ) : (
          <main className="space-y-4">
            <ReplayControls frames={model.rec.frames} idx={at} setIdx={setIdx} playing={playing} setPlaying={setPlaying} speed={speed} setSpeed={setSpeed} live={live} />
            <div className="grid gap-4 lg:grid-cols-3">
              <div className="min-w-0 lg:col-span-2">
                <PriceChart model={model} idx={at} />
              </div>
              <div className="min-w-0 space-y-4">
                <VerdictCard model={model} idx={at} />
                <BlockedCounter model={model} idx={at} />
              </div>
            </div>
            <div className="grid gap-4 lg:grid-cols-3">
              <div className="min-w-0 lg:col-span-2">
                <Leaderboard model={model} live={live} />
              </div>
              <div className="min-w-0 space-y-4">
                <AgentPanel model={model} idx={at} />
                <MigratePanel model={model} idx={at} live={live} />
              </div>
            </div>
            <div className="grid gap-4 lg:grid-cols-3">
              <div className="min-w-0 lg:col-span-2">
                <Receipts model={model} idx={at} />
              </div>
              <div className="min-w-0">
                <ReactivePanel model={model} idx={at} />
              </div>
            </div>
            <footer className="pb-6 pt-2 text-center text-xs text-muted">
              Every number on this page is recomputed from on-chain logs and recorded holdings. Pool {model.rec.meta.enforcePoolId.slice(0, 10)}… · twin{" "}
              {model.rec.meta.shadowPoolId.slice(0, 10)}…
            </footer>
          </main>
        )}
      </div>
    </TipProvider>
  );
}
