import { useEffect } from "react";
import { Button } from "./ui/button";
import type { Frame } from "@adh/types.ts";

const SPEEDS = [0.5, 1, 2, 4];

export function ReplayControls({
  frames,
  idx,
  setIdx,
  playing,
  setPlaying,
  speed,
  setSpeed,
  live,
}: {
  frames: Frame[];
  idx: number;
  setIdx: (i: number) => void;
  playing: boolean;
  setPlaying: (p: boolean) => void;
  speed: number;
  setSpeed: (s: number) => void;
  live: boolean;
}) {
  const n = frames.length;
  const f = frames[idx];

  useEffect(() => {
    if (!playing || live) return;
    if (idx >= n - 1) {
      setPlaying(false);
      return;
    }
    const t = setTimeout(() => setIdx(idx + 1), 1400 / speed);
    return () => clearTimeout(t);
  }, [playing, idx, n, speed, live, setIdx, setPlaying]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (live || (e.target as HTMLElement)?.tagName === "INPUT") return;
      if (e.key === " ") {
        e.preventDefault();
        setPlaying(!playing);
      } else if (e.key === "ArrowRight") setIdx(Math.min(n - 1, idx + 1));
      else if (e.key === "ArrowLeft") setIdx(Math.max(0, idx - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [live, playing, idx, n, setIdx, setPlaying]);

  return (
    <div className="rounded-xl border border-border bg-card px-4 py-3 shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        {!live && (
          <>
            <Button size="sm" variant="solid" onClick={() => (idx >= n - 1 ? (setIdx(0), setPlaying(true)) : setPlaying(!playing))} aria-label={playing ? "Pause" : "Play"}>
              {playing ? "❚❚ Pause" : idx >= n - 1 ? "↺ Replay" : "▶ Play"}
            </Button>
            <Button size="sm" onClick={() => setIdx(Math.max(0, idx - 1))} aria-label="Step back" disabled={idx === 0}>
              ◀
            </Button>
            <Button size="sm" onClick={() => setIdx(Math.min(n - 1, idx + 1))} aria-label="Step forward" disabled={idx >= n - 1}>
              ▶
            </Button>
            <div className="flex rounded-lg border border-border p-0.5 text-xs" role="group" aria-label="Speed">
              {SPEEDS.map((s) => (
                <button key={s} onClick={() => setSpeed(s)} className={`rounded-md px-2 py-1 ${speed === s ? "bg-card-2 font-semibold" : "text-muted"}`}>
                  {s}×
                </button>
              ))}
            </div>
          </>
        )}
        {live && (
          <span className="inline-flex items-center gap-2 text-sm font-medium">
            <span className="relative flex h-2.5 w-2.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-ok opacity-60" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-ok" />
            </span>
            Live, following the chain
          </span>
        )}
        <span className="ml-auto tabular font-mono text-xs text-muted">
          step {idx + 1}/{n} · block {f?.blockNumber ?? "–"}
        </span>
      </div>
      {!live && (
        <input
          type="range"
          min={0}
          max={Math.max(0, n - 1)}
          value={idx}
          onChange={(e) => {
            setPlaying(false);
            setIdx(Number(e.target.value));
          }}
          className="mt-3 w-full"
          aria-label="Scrub timeline"
        />
      )}
      <p className="mt-2 text-base font-medium sm:text-lg">{f?.label ?? "–"}</p>
    </div>
  );
}
