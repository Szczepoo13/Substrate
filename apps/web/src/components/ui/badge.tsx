import { cva, type VariantProps } from "class-variance-authority";
import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const badge = cva("inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold whitespace-nowrap", {
  variants: {
    tone: {
      ok: "bg-ok-bg text-ok",
      bad: "bg-bad-bg text-bad",
      warn: "bg-warn-bg text-warn",
      neutral: "bg-card-2 text-muted",
      accent: "bg-card-2 text-accent",
    },
  },
  defaultVariants: { tone: "neutral" },
});

export function Badge({ className, tone, ...p }: HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badge>) {
  return <span className={cn(badge({ tone }), className)} {...p} />;
}
