import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { GLOSSARY, type TermKey } from "@/lib/glossary";
import { cn } from "@/lib/utils";

const W = 256; // card width
const GAP = 8;

/**
 * A word with its definition one hover, focus or tap away: dotted underline, a small card above it (below when there's
 * no room). The card lives in a portal with fixed positioning, so no scrolling table or rounded card clips it, and it
 * stays inside the screen. The definition is also the button's accessible description.
 */
export function Term({ k, children, className }: { k: TermKey; children: ReactNode; className?: string }) {
  const id = useId();
  const ref = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLSpanElement>(null);
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const open = hover || focus || pinned;

  useLayoutEffect(() => {
    if (!open) return setPos(null);
    const place = () => {
      const r = ref.current?.getBoundingClientRect();
      const h = card.current?.offsetHeight ?? 80;
      if (!r) return;
      const vw = document.documentElement.clientWidth;
      const left = Math.min(Math.max(GAP, (r.left + r.right) / 2 - W / 2), vw - W - GAP);
      const above = r.top - GAP - h;
      setPos({ left, top: above >= GAP ? above : r.bottom + GAP });
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open]);

  return (
    <>
      <button
        ref={ref}
        type="button"
        aria-describedby={id}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        onFocus={() => setFocus(true)}
        onBlur={() => {
          setFocus(false);
          setPinned(false);
        }}
        onClick={() => {
          // a second click (or tap) closes the card even while the pointer and focus are still on the word
          if (pinned) {
            setPinned(false);
            setHover(false);
            setFocus(false);
            ref.current?.blur();
          } else setPinned(true);
        }}
        onKeyDown={(e) => e.key === "Escape" && (setPinned(false), setFocus(false), setHover(false))}
        className={cn(
          "inline cursor-help underline decoration-dotted decoration-[1.5px] underline-offset-[3px] [decoration-color:color-mix(in_oklab,currentColor_55%,transparent)]",
          className,
        )}
      >
        {children}
      </button>
      {createPortal(
        <span
          ref={card}
          id={id}
          role="tooltip"
          style={{ width: W, left: pos?.left ?? -9999, top: pos?.top ?? 0 }}
          className={cn(
            "pointer-events-none fixed z-50 rounded-xl bg-fg px-3 py-2 text-left text-xs font-normal normal-case leading-relaxed tracking-normal text-bg shadow-[var(--shadow-pop)] transition-opacity duration-150",
            open && pos ? "opacity-100" : "opacity-0",
          )}
        >
          {GLOSSARY[k]}
        </span>,
        document.body,
      )}
    </>
  );
}
