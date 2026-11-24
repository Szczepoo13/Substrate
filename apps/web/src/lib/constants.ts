import type { ReasonName } from "@adh/types.ts";

/** The demo mandate (SPEC §5, contracts/script/DeployLib.sol). The verdict card uses it to spell out the failing
 *  comparison when a recording doesn't carry its own mandate. */
export const DEMO_MANDATE = {
  maxDiscountBps: 30,
  premiumTolBps: 10,
  maxExecDeviationBps: 5,
  maxIntraBlockBps: 10,
  minActiveWidth: 30,
  maxActiveWidth: 60,
  activeMarginTicks: 5,
  activeCooldownSec: 4 * 3600,
  maxActiveRatio: 12,
  baseDriftTicks: 10,
  maxPublicRebaseNavBps: 5,
  maxOracleAgeSec: 86400,
  emaTauSec: 600,
};
export type MandateView = typeof DEMO_MANDATE;

export const REASON_TEXT: Record<ReasonName, string> = {
  ORACLE_STALE: "NAV oracle is stale",
  OUT_OF_BAND: "price is outside the NAV band",
  EXEC_DEVIATION: "price moved away from the price memory",
  INTRA_BLOCK: "price jumped inside this block",
  NOT_CONTAINED: "range doesn't cover price, memory and NAV",
  WIDTH: "range width outside the allowed window",
  COOLDOWN: "active range changed too recently",
  RATIO: "active position too large vs the base",
  CAP: "vault above its value cap",
  RANGE_STACKED: "old range still holds liquidity",
  BASE_COVERAGE: "base doesn't cover band ± drift",
  BAD_ACTION: "action not allowed for this call",
};

/** One sentence per verdict, for people who don't read reason codes. */
export const REASON_PLAIN: Record<ReasonName | "APPROVED", string> = {
  APPROVED: "Price, its recent memory and NAV agree, and the new range covers all three.",
  ORACLE_STALE: "The NAV feed is out of date, so nothing moves until it's fresh.",
  OUT_OF_BAND: "The price is outside the band the curator allows around NAV.",
  EXEC_DEVIATION: "The price had just been pushed away from where it's been trading. Moving the range onto it now would lock in the attacker's price.",
  INTRA_BLOCK: "The price jumped inside this same block, which is what a sandwich looks like.",
  NOT_CONTAINED: "The new range doesn't cover the price, its recent memory and NAV.",
  WIDTH: "The range is tighter or wider than the mandate allows.",
  COOLDOWN: "The range was changed too recently.",
  RATIO: "The active position is too large next to the base.",
  CAP: "The vault is above its value cap.",
  RANGE_STACKED: "The old range still holds liquidity.",
  BASE_COVERAGE: "The base range no longer covers the band.",
  BAD_ACTION: "This call isn't allowed to make that move.",
};

/** Allocator colours (validated categorical hues that work in both themes). */
export const ALLOCATOR_COLORS = ["#3b82f6", "#f59e0b", "#e5484d", "#8e4ec6", "#12a594"];

/** The public repository, and a link to one file in it (what the site shows instead of a bare path). */
export const REPO = "https://github.com/Szczepoo13/Substrate";
export const codeUrl = (path: string): string => `${REPO}/blob/main/${path}`;
