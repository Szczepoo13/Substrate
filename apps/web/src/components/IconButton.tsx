import type { ReactNode } from "react";

/** Round ghost button for a single icon (theme, stage, previous / next step). */
export function IconButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-card-2 hover:text-fg active:scale-95 disabled:pointer-events-none disabled:opacity-30"
    >
      {children}
    </button>
  );
}
