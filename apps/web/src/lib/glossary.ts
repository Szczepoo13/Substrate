/** The words a newcomer meets on this page, defined once. Shown where the word appears (see components/Term). */
export const GLOSSARY = {
  nav: "Net asset value: what one sUSDe is really worth in USDe, read on chain from the sUSDe vault. The pool's fair price.",
  bps: "Basis points. 1 bp = 0.01%, so 28 bps = 0.28%. On this pool one tick is about one bp.",
  band: "Where the pool price may be when liquidity moves: from 10 bps above NAV to 30 bps below it. The curator sets it.",
  memory:
    "The hook's own record of where the price has been trading: the last block's close and a 10-minute average of past closes. A price pushed one block ago doesn't match it yet.",
  mandate: "The curator's rules for every liquidity move: where the price must be, how wide and how big a range may be, how often it may change.",
  allocator: "Whoever moves a vault's liquidity: a market maker, a bot or an AI agent. Not trusted: the hook checks every move.",
  protected: "The pool guarded by the hook. A move that breaks the mandate is refused and leaves an on-chain receipt.",
  twin: "An identical pool with no rules. It executes every move, so the gap between the two pools is what the hook saved.",
  range: "The price interval where a vault puts its liquidity. Moving it is a rebalance.",
  pnl: "How much the vault's value changed over the run, with every token valued at NAV.",
  markout: "What the vault's moves earned or lost once the price had settled back after each one.",
  timeInRange: "Share of the run in which the vault's active range covered the price, so it was earning fees.",
  reactive: "Reactive Network watches events on one chain and calls contracts on another. Here it brings NAV from Ethereum and re-centres vaults, with no keeper bot.",
} as const;

export type TermKey = keyof typeof GLOSSARY;

/** Reason codes in a few words, for tables and lists (the full sentence is REASON_PLAIN). */
export const REASON_SHORT: Record<string, string> = {
  ORACLE_STALE: "stale NAV",
  OUT_OF_BAND: "outside the band",
  EXEC_DEVIATION: "pushed price",
  INTRA_BLOCK: "same-block jump",
  NOT_CONTAINED: "range misses NAV",
  WIDTH: "range width",
  COOLDOWN: "too soon",
  RATIO: "too large",
  CAP: "vault cap",
  RANGE_STACKED: "old range still open",
  BASE_COVERAGE: "base off the band",
  BAD_ACTION: "action not allowed",
};

/** "pushed price, range width ×2" from a { reason: count } map */
export function reasonsPlain(r: Partial<Record<string, number>>): string {
  return Object.entries(r)
    .filter(([, n]) => (n ?? 0) > 0)
    .map(([k, n]) => `${REASON_SHORT[k] ?? k}${n! > 1 ? ` ×${n}` : ""}`)
    .join(", ");
}
