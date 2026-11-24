import { AnimatePresence, motion } from "motion/react";
import { useEffect } from "react";
import { Pause, Play, RotateCcw, SkipBack, SkipForward } from "lucide-react";
import type { Frame } from "@adh/types.ts";
import { cn } from "@/lib/utils";
import { chapterOf, storyLine } from "@/lib/story";
import type { Marker } from "@/lib/view";
import { IconButton } from "./IconButton";

const SPEEDS = [1, 2, 4];
/** what each chapter shows, on hover */
const CHAPTER_HINT: Record<string, string> = {
  "Too narrow": "A market maker asks for a range tighter than the mandate allows.",
  "Push, then rebalance": "The price is pushed for one block, and the AI agent rebalances onto it in the next block.",
  Sandwich: "The price is pushed and a bot rebalances inside the same block.",
  Oversized: "A market maker makes its active range bigger than the mandate allows.",
  Migration: "The owner moves capital to another vault. Exits are never blocked.",
  Reactive: "Fair value rises on Ethereum. Reactive Network relays it and re-centres the vaults.",
};
const EASE = [0.23, 1, 0.32, 1] as const;
/** must match .timeline-range's thumb width: the thumb's centre travels from THUMB/2 to width - THUMB/2 */
const THUMB = 14;

/** keys inside these keep their own meaning (activate a button, move between tabs, type) */
const OWN_KEYS = 'input, textarea, select, button, a, [role="tab"], [contenteditable="true"]';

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
  // same position as the native thumb's centre, so markers and progress line up with it
  const at = (i: number) => `calc(${THUMB / 2}px + (100% - ${THUMB}px) * ${n > 1 ? i / (n - 1) : 0})`;
  const m = markers.find((x) => x.idx === idx);
  const line = f ? storyLine(f.label, m && { approved: m.kind === "approved", twinExecuted: m.twinExecuted }) : "–";

  useEffect(() => {
    if (!playing || live) return;
    if (atEnd) {
      setPlaying(false);
      return;
    }
    // a frame that changes nothing (same line, no verdict) goes by quickly: the story, not the waiting, takes time
    const next = frames[idx + 1];
    const quiet = !!next && !markers.some((x) => x.idx === idx + 1) && storyLine(next.label) === storyLine(frames[idx].label);
    const t = setTimeout(() => setIdx(idx + 1), (quiet ? 220 : 1400) / speed);
    return () => clearTimeout(t);
  }, [playing, idx, atEnd, speed, live, setIdx, setPlaying, frames, markers]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (live || e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.target as HTMLElement | null)?.closest?.(OWN_KEYS)) return;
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
            <IconButton label="Previous step" onClick={() => setIdx(Math.max(0, idx - 1))} disabled={idx === 0}>
              <SkipBack size={15} />
            </IconButton>
            <IconButton label="Next step" onClick={() => setIdx(Math.min(n - 1, idx + 1))} disabled={atEnd}>
              <SkipForward size={15} />
            </IconButton>

            {/* rail, progress and verdict marks are drawn under a transparent range input: a click anywhere on the
                track (a mark included) jumps there, and only the native thumb sits on top */}
            <div className="relative order-last mx-1 h-10 basis-full sm:order-none sm:basis-0 sm:flex-1">
              <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-card-2" aria-hidden />
              <div className="absolute left-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-fg/80" style={{ width: at(idx) }} aria-hidden />
              {markers.map((x) => (
                <span
                  key={x.idx}
                  aria-hidden
                  data-marker={x.kind}
                  className={cn(
                    "pointer-events-none absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-bg",
                    x.kind === "rejected" ? "bg-bad" : "bg-ok",
                    x.idx > idx && "opacity-35",
                  )}
                  style={{ left: at(x.idx) }}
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
                aria-valuetext={`Step ${idx + 1} of ${n}: ${line}`}
                className="timeline-range absolute inset-0 h-10 w-full"
              />
            </div>

            <div className="ml-auto flex shrink-0 text-sm font-medium sm:ml-0" role="group" aria-label="Speed">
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

      {!live && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5" aria-label="Chapters">
          <span className="mr-1 text-sm text-muted">Jump to</span>
          {frames.map((fr, i) => ({ i, name: chapterOf(fr.label) })).filter((c) => c.name).map((c) => (
            <button
              key={c.i}
              onClick={() => {
                setIdx(c.i);
                setPlaying(false);
              }}
              title={CHAPTER_HINT[c.name!]}
              className={cn(
                "rounded-full border px-2.5 py-1 text-sm transition-colors duration-150",
                idx === c.i ? "border-fg bg-fg text-bg" : idx > c.i ? "border-border text-fg" : "border-border text-muted hover:text-fg",
              )}
            >
              {c.name}
            </button>
          ))}
          <span className="ml-auto hidden items-center gap-3 pl-3 text-sm text-muted sm:inline-flex" aria-hidden>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-bad" /> refused
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-ok" /> approved
            </span>
          </span>
        </div>
      )}

      <div className="mt-5 min-h-[2.5rem]">
        {/* keyed by the text: stretches of identical lines (calm, cooldown, markout) don't re-animate every step */}
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.p
            key={line}
            data-story
            className="font-display max-w-3xl text-xl font-medium leading-snug sm:text-2xl"
            initial={{ opacity: 0, y: 6, filter: "blur(3px)" }}
            animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
            exit={{ opacity: 0, transition: { duration: 0.1 } }}
            transition={{ duration: 0.22, ease: EASE }}
          >
            {line}
          </motion.p>
        </AnimatePresence>
        <p className="mt-1.5 text-sm text-muted">
          Step {idx + 1} of {n}
          {f ? `, block ${f.blockNumber}` : ""}
        </p>
      </div>
    </div>
  );
}
