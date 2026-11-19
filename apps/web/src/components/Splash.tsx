import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";

const CELLS = 20;
const EASE = [0.23, 1, 0.32, 1] as const;

/** The sandwich: three layers, the signal-orange one on top (the mandate over the pool's liquidity). */
export function Logo({ size = 22, animate = false }: { size?: number; animate?: boolean }) {
  const reduce = useReducedMotion();
  const bars = [
    { y: 6, fill: "var(--signal)", opacity: 1 },
    { y: 13.5, fill: "currentColor", opacity: 1 },
    { y: 21, fill: "currentColor", opacity: 0.4 },
  ];
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      {bars.map((b, i) => (
        <motion.rect
          key={i}
          x={5}
          y={b.y}
          width={22}
          height={5}
          rx={1.5}
          fill={b.fill}
          opacity={b.opacity}
          initial={animate && !reduce ? { y: -18 - i * 6, opacity: 0 } : false}
          animate={{ y: 0, opacity: b.opacity }}
          transition={{ type: "spring", duration: 0.55, bounce: 0.35, delay: animate ? 0.12 + (2 - i) * 0.09 : 0 }}
        />
      ))}
    </svg>
  );
}

/**
 * Opening screen while the run loads: the logo assembles, the bar shows real progress (the recording, then the
 * report computed from its logs). Once per browser session; `?nosplash=1` skips it.
 */
export function Splash({ target, done }: { target: number; done: boolean }) {
  const [show] = useState(() => {
    try {
      if (new URLSearchParams(window.location.search).get("nosplash") === "1") return false;
      if (sessionStorage.getItem("substrate-splash")) return false;
      sessionStorage.setItem("substrate-splash", "1");
    } catch {
      // storage unavailable: show it
    }
    return true;
  });
  const [pct, setPct] = useState(0);
  const [visible, setVisible] = useState(show);
  const shown = useRef(0);
  const started = useRef(performance.now());

  // ease the displayed number towards the real progress, never backwards
  useEffect(() => {
    if (!visible) return;
    let raf = 0;
    const tick = () => {
      const goal = done ? 100 : Math.min(97, target);
      shown.current += (goal - shown.current) * 0.12 + (goal > shown.current ? 0.15 : 0);
      if (shown.current > goal) shown.current = goal;
      setPct(Math.round(shown.current));
      if (shown.current < goal - 0.01) raf = requestAnimationFrame(tick); // restarts when target / done change
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, done, visible]);

  // never block the page: whatever the load state, the splash leaves after 4 s
  useEffect(() => {
    if (!visible) return;
    const t = setTimeout(() => setVisible(false), 4000);
    return () => clearTimeout(t);
  }, [visible]);

  // leave once loaded and the logo has had time to land (never longer than needed)
  useEffect(() => {
    if (!visible || !done || pct < 100) return;
    const wait = Math.max(0, 900 - (performance.now() - started.current));
    const t = setTimeout(() => setVisible(false), wait + 120);
    return () => clearTimeout(t);
  }, [visible, done, pct]);

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key="splash"
          className="splash-grid fixed inset-0 z-50 grid place-items-center bg-bg"
          exit={{ opacity: 0 }}
          transition={{ duration: 0.25, ease: EASE }}
          role="status"
          aria-label={`Loading ${pct}%`}
        >
          <motion.div exit={{ scale: 0.96, filter: "blur(4px)" }} transition={{ duration: 0.25, ease: EASE }} className="flex flex-col items-center">
            <div className="relative">
              <div className="absolute left-2 top-2 h-full w-full bg-signal" aria-hidden />
              <div className="relative grid h-36 w-36 place-items-center border border-fg bg-card text-fg">
                <Logo size={84} animate />
              </div>
            </div>
            <p className="font-display mt-6 text-2xl font-semibold tracking-tight">Substrate</p>
            <div className="mt-4 flex items-center gap-3">
              <div className="flex h-3.5 w-44 gap-[3px] border border-fg p-[2px]" aria-hidden>
                {Array.from({ length: CELLS }, (_, i) => (
                  <span key={i} className="h-full flex-1 transition-colors duration-100" style={{ background: i < Math.round((pct / 100) * CELLS) ? "var(--signal)" : "transparent" }} />
                ))}
              </div>
              <span className="tabular w-10 font-mono text-xs">{pct}%</span>
            </div>
            <p className="mt-3 font-mono text-[11px] text-muted">{pct < 45 ? "loading the recorded run" : pct < 95 ? "recomputing every number from the logs" : "ready"}</p>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
