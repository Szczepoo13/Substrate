import { REPO } from "@/lib/constants";
import { Studies } from "./Studies";
import { Sweep } from "./Sweep";

/** Every study behind the claims: one card per finding, grouped by the question it answers, the method one click away. */
export function Evidence() {
  return (
    <div className="pb-8">
      <div className="mt-6 max-w-3xl">
        <h1 className="font-display text-4xl font-semibold leading-[1.05] sm:text-5xl">The evidence</h1>
        <p className="mt-4 text-[16px] leading-relaxed text-muted">
          Three questions, answered on real history and on the real contracts. Open any card to see how it was measured.
        </p>
      </div>
      <Studies />
      <Sweep />
      <p className="mt-12 text-sm text-muted">
        Every number on this page can be rerun from the{" "}
        <a href={REPO} target="_blank" rel="noreferrer" className="font-medium text-fg underline decoration-border underline-offset-4 hover:decoration-fg">
          code on GitHub
        </a>
        .
      </p>
    </div>
  );
}
