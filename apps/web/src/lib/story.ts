/** Plain-language lines for the replay. The recorded labels are written for engineers (ENFORCE / SHADOW, reason
 *  codes, tick counts); the page tells the same story in words. The lines never state a verdict themselves: the
 *  outcome is appended from the hook's actual verdict at that frame, so the headline can't contradict the hook. */
const RULES: [RegExp, string][] = [
  [/^vaults funded.*$/i, "Three allocators open vaults. Every move hits a protected pool and an unprotected twin."],
  [/^calm market$/i, "Calm market. Price sits on NAV."],
  [/^range bot sets active range.*$/i, "The range bot centres a range on fair value."],
  [/^greedy MM tries a (\d+)-tick range.*$/i, "The greedy market maker tries a narrow $1 bps range."],
  [/^AI agent \(calm news\).*$/i, "The AI agent places a range around price and NAV."],
  [/^cooldown passes, normal flow$/i, "Normal trading while the cooldown runs."],
  [/^block N: attacker pushes the price \+?(\d+) ticks.*$/i, "An attacker pushes the price $1 bps off NAV for one block."],
  [/^block N\+1: AI agent reads "([^"]+)".*$/i, "Next block: the AI agent reads “$1” and chases the pushed price."],
  [/^block N\+2: arbitrage pulls.*$/i, "Arbitrage pulls the price back to NAV, straight through the twin's new range."],
  [/^markout window$/i, "Counting what each pool kept."],
  [/^same block: push \+ range-bot rebalance.*$/i, "A sandwich: the price is pushed and the range bot rebalances in the same block."],
  [/^arbitrage restores NAV$/i, "Arbitrage restores NAV."],
  [/^greedy MM over-sizes the active range.*$/i, "The greedy market maker over-sizes its active range."],
  [/^settle$/i, "Settling."],
  [/^owner migrates capital from (.+?) to (.+?) \(migrateTo\)$/i, "The owner moves capital from $1 to $2 in one call."],
  [/^sUSDe yield accrues \(\+(\d+) bps NAV\).*$/i, "sUSDe earns yield (+$1 bps). Reactive relays the new NAV from Ethereum."],
  [/^price follows NAV; Reactive triggers.*?(\d+)\/(\d+) vault bases re-centred.*$/i, "Price follows NAV. Reactive re-centres $1 of $2 base ranges."],
  [/^after rebase$/i, "Calm again, on the new NAV."],
];

/** what a label claims about the verdict (": APPROVED", ": ENFORCE rejects (X), SHADOW …"): dropped in the fallback */
const CLAIM = /:\s*(ENFORCE|SHADOW|APPROVED|REJECTED)\b.*$/i;

/** The hook's verdict on the protected pool at this frame, and whether the twin executed the same move. */
export interface Outcome {
  approved: boolean;
  twinExecuted: boolean;
}

/** Short chapter names for the timeline's jump chips (the story's turning points). */
const CHAPTERS: [RegExp, string][] = [
  [/^greedy MM tries a \d+-tick range/i, "Too narrow"],
  [/^block N\+1: AI agent reads/i, "Push, then rebalance"],
  [/^same block: push \+ range-bot rebalance/i, "Sandwich"],
  [/^greedy MM over-sizes the active range/i, "Oversized"],
  [/^owner migrates capital/i, "Migration"],
  [/^price follows NAV; Reactive triggers/i, "Reactive"],
];

export const chapterOf = (label: string): string | undefined => CHAPTERS.find(([re]) => re.test(label))?.[1];

/** true when a label has a hand-written line (the fallback only cleans up wording) */
export const hasStory = (label: string): boolean => RULES.some(([re]) => re.test(label.replace(/\s*\(\d+ min\)$/, "").trim()));

export function storyLine(label: string, outcome?: Outcome): string {
  const s = label.replace(/\s*\(\d+ min\)$/, "").trim();
  const rule = RULES.find(([re]) => re.test(s));
  let line = rule
    ? s.replace(rule[0], rule[1])
    : s
        .replace(CLAIM, "")
        .replace(/\bENFORCE\b/g, "protected pool")
        .replace(/\bSHADOW\b/g, "twin")
        .replace(/\b(\d+)[- ]ticks?\b/g, "$1 bps");
  line = line.charAt(0).toUpperCase() + line.slice(1);
  if (!/[.!?]$/.test(line)) line += ".";
  if (!outcome) return line;
  return `${line} ${outcome.approved ? "Approved." : outcome.twinExecuted ? "Rejected; the twin executes it." : "Rejected."}`;
}
