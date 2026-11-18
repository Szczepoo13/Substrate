/** Plain-language lines for the replay. The recorded labels are written for engineers (ENFORCE / SHADOW, reason
 *  codes, tick counts); the page tells the same story in words. Unknown labels fall back to a light clean-up. */
const RULES: [RegExp, string][] = [
  [/^vaults funded.*$/i, "Three allocators open vaults. Every move hits a protected pool and an unprotected twin."],
  [/^calm market$/i, "Calm market. Price sits on NAV."],
  [/^range bot sets active range.*APPROVED$/i, "The range bot centres a range on fair value. Approved."],
  [/^greedy MM tries a (\d+)-tick range.*$/i, "The greedy market maker tries a $1 bps range, tighter than the mandate allows. Rejected; the twin lets it through."],
  [/^AI agent \(calm news\).*APPROVED$/i, "The AI agent places a range that covers price and NAV. Approved."],
  [/^cooldown passes, normal flow$/i, "Normal trading while the cooldown runs."],
  [/^block N: attacker pushes the price \+?(\d+) ticks.*$/i, "An attacker pushes the price $1 bps off NAV for one block."],
  [/^block N\+1: AI agent reads "([^"]+)".*$/i, "Next block: the AI agent reads “$1” and chases the pushed price. Rejected; the twin executes it."],
  [/^block N\+2: arbitrage pulls.*$/i, "Arbitrage pulls the price back to NAV, straight through the twin's new range."],
  [/^markout window$/i, "Counting what each pool kept."],
  [/^same block: push \+ range-bot rebalance.*$/i, "A sandwich: price pushed and a rebalance in the same block. Rejected."],
  [/^arbitrage restores NAV$/i, "Arbitrage restores NAV."],
  [/^greedy MM over-sizes the active range.*$/i, "The greedy market maker over-sizes its active range. Rejected."],
  [/^settle$/i, "Settling."],
  [/^owner migrates capital from (.+?) to (.+?) \(migrateTo\)$/i, "The owner moves capital from $1 to $2 in one call."],
  [/^sUSDe yield accrues \(\+(\d+) bps NAV\).*$/i, "sUSDe earns yield (+$1 bps). Reactive relays the new NAV from Ethereum."],
  [/^price follows NAV; Reactive triggers.*?(\d+)\/(\d+) vault bases re-centred.*$/i, "Price follows NAV. Reactive re-centres $1 of $2 base ranges."],
  [/^after rebase$/i, "Calm again, on the new NAV."],
];

export function storyLine(label: string): string {
  const s = label.replace(/\s*\(\d+ min\)$/, "").trim();
  for (const [re, out] of RULES) if (re.test(s)) return s.replace(re, out);
  const plain = s
    .replace(/\bENFORCE\b/g, "protected pool")
    .replace(/\bSHADOW\b/g, "twin")
    .replace(/\b(\d+)[- ]ticks?\b/g, "$1 bps");
  const line = plain.charAt(0).toUpperCase() + plain.slice(1);
  return /[.!?]$/.test(line) ? line : `${line}.`;
}
