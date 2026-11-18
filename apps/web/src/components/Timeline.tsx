import { AnimatePresence, motion } from "motion/react";
import { useEffect } from "react";
import { Pause, Play, RotateCcw, SkipBack, SkipForward } from "lucide-react";
import type { Frame } from "@adh/types.ts";
import { cn } from "@/lib/utils";
import { storyLine } from "@/lib/story";

const SPEEDS = [1, 2, 4];
const EASE = [0.23, 1, 0.32, 1] as const;

export interface Marker {
  idx: number;
  kind: "rejected" | "approved";
}

/** Playback + scrubber with the story's verdict moments marked on the track. Space / arrows control it. */
export function Timeline({
  frames,
  idx,
  setIdx,
  playing,
  setPlaying,
  speed,
  setSpeed,
  live,
  markers,
}: {
  frames: Frame[];
  idx: number;
  setIdx: (i: number) => void;
  playing: boolean;
  setPlaying: (p: boolean) => void;
  speed: number;
  setSpeed: (s: number) => void;
  live: boolean;
  markers: Marker[];
}) {
  const n = frames.length;
  const f = frames[idx];
  const atEnd = idx >= n - 1;
  const pct = (i: number) => (n > 1 ? (i / (n - 1)) * 100 : 0);

  useEffect(() => {
    if (!playing || live) return;
    if (atEnd) {
      setPlaying(false);
      return;
    }
    const t = setTimeout(() => setIdx(idx + 1), 1400 / speed);
    return () => clearTimeout(t);
  }, [playing, idx, atEnd, speed, live, setIdx, setPlaying]);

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
    <div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 sm:flex-nowrap">
        {!live ? (
          <>
            <button
              onClick={() => (atEnd ? (setIdx(0), setPlaying(true)) : setPlaying(!playing))}
              aria-label={playing ? "Pause" : atEnd ? "Replay" : "Play"}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-fg text-bg transition-transform duration-150 ease-[var(--ease-out)] hover:scale-105 active:scale-95"
            >
              {playing ? <Pause size={16} fill="currentColor" /> : atEnd ? <RotateCcw size={16} /> : <Play size={16} fill="currentColor" className="ml-0.5" />}
            </button>
            <IconBtn label="Previous step" onClick={() => setIdx(Math.max(0, idx - 1))} disabled={idx === 0}>
              <SkipBack size={15} />
            </IconBtn>
            <IconBtn label="Next step" onClick={() => setIdx(Math.min(n - 1, idx + 1))} disabled={atEnd}>
              <SkipForward size={15} />
            </IconBtn>

            {/* track with the verdict moments; click a marker to jump there */}
            <div className="relative order-last mx-1 h-10 basis-full sm:order-none sm:basis-0 sm:flex-1">
              <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-card-2" />
              <div className="absolute left-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-fg/80" style={{ width: `${pct(idx)}%` }} />
              {markers.map((m) => (
                <button
                  key={`${m.kind}-${m.idx}`}
                  aria-label={`Jump to ${m.kind} at step ${m.idx + 1}`}
                  onClick={() => {
                    setPlaying(false);
                    setIdx(m.idx);
                  }}
                  className={cn(
                    "absolute top-1/2 z-10 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-bg transition-transform duration-150 ease-[var(--ease-out)] hover:scale-125",
                    m.kind === "rejected" ? "bg-bad" : "bg-ok",
                    m.idx > idx && "opacity-35",
                  )}
                  style={{ left: `${pct(m.idx)}%` }}
                />
              ))}
              <input
                type="range"
                min={0}
                max={Math.max(0, n - 1)}
                value={idx}
                onChange={(e) => {
                  setPlaying(false);
                  setIdx(Number(e.target.value));
                }}
                aria-label="Scrub timeline"
                className="timeline-range absolute inset-0 h-10 w-full"
              />
            </div>

            <div className="ml-auto flex shrink-0 text-xs font-medium sm:ml-0" role="group" aria-label="Speed">
              {SPEEDS.map((s) => (
                <button
                  key={s}
                  onClick={() => setSpeed(s)}
                  aria-pressed={speed === s}
                  className={cn("rounded-md px-1.5 py-1 transition-colors duration-150", speed === s ? "text-fg" : "text-muted hover:text-fg")}
                >
                  {s}×
                </button>
              ))}
            </div>
          </>
        ) : (
          <span className="inline-flex items-center gap-2 text-sm font-medium">
            <span className="h-2 w-2 rounded-full bg-ok" /> Following the chain
          </span>
        )}
      </div>

      <div className="mt-5 min-h-[2.5rem]">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.p
            key={f?.step ?? -1}
            data-story
            className="font-display max-w-3xl text-xl font-medium leading-snug sm:text-2xl"
            initial={{ opacity: 0, y: 6, filter: "blur(3px)" }}
            animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
            exit={{ opacity: 0, transition: { duration: 0.1 } }}
            transition={{ duration: 0.22, ease: EASE }}
          >
            {f ? storyLine(f.label) : "–"}
          </motion.p>
        </AnimatePresence>
        <p className="mt-1 text-xs text-muted">
          Step {idx + 1} of {n} · block {f?.blockNumber ?? "–"}
        </p>
      </div>
    </div>
  );
}

function IconBtn({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-card-2 hover:text-fg active:scale-95 disabled:pointer-events-none disabled:opacity-30"
    >
      {children}
    </button>
  );
}
