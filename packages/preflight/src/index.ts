/**
 * Preflight: ask the pool before you sign. `canRebalance` simulates the allocator's `setActive(plan)` against the
 * live chain (eth_simulateV1, nothing is sent) and returns the hook's verdict, decoded from the vault's events:
 * would it apply, and if not, which rule refused it and with which numbers. `suggestRange` proposes a range the
 * mandate allows, `maxLiquidity` sizes it to what the vault can fund and the mandate's ratio. For ALMs, bots and agents.
 */
import { decodeEventLog, erc20Abi, numberToHex, type Abi, type Address, type Hex, type PublicClient } from "viem";
import { simulateCalls } from "viem/actions";
import { mandateVaultAbi, substrateMandateHookAbi } from "@substrate/abi";
import { REASONS, amountsForLiquidity, liquidityForAmounts, poolStateSlot } from "@substrate/adherence";

export interface Plan {
  tickLower: number;
  tickUpper: number;
  liquidity: bigint;
  expectedTick: number;
  maxTickSlippage: number;
  deadline: bigint;
}

export interface PoolState {
  tick: number;
  prevClose: number;
  ema: number;
  navTick: number;
  bandLo: number;
  bandHi: number;
  oracleFresh: boolean;
}

/** The parts of the curator's mandate an allocator plans against (read from the hook, never assumed). */
export interface MandateRules {
  minActiveWidth: number;
  maxActiveWidth: number;
  activeMarginTicks: number;
  maxActiveRatio: number;
  activeCooldownSec: number;
  maxExecDeviationBps: number;
  maxIntraBlockBps: number;
}

export interface Verdict {
  /** the move would be applied (ActiveSet) */
  wouldApply: boolean;
  /** the rule that refused it (PolicyViolationRejected), e.g. EXEC_DEVIATION */
  reason?: string;
  /** one sentence for a person or a model */
  explanation: string;
  /** what the hook saw (ticks) when it decided */
  seen?: { tick: number; prevClose: number; ema: number; navTick: number };
  /** the call itself reverted (not a policy refusal: e.g. not the allocator, deadline, slippage, funds) */
  reverted?: string;
  gasUsed: bigint;
}

const VAULT = mandateVaultAbi as Abi;
const HOOK = substrateMandateHookAbi as Abi;
const EXTSLOAD = [
  { type: "function", name: "extsload", stateMutability: "view", inputs: [{ type: "bytes32" }], outputs: [{ type: "bytes32" }] },
] as const;

/** Plain sentences per rule; same wording as the dashboard. */
export const REASON_PLAIN: Record<string, string> = {
  ORACLE_STALE: "the NAV feed is out of date",
  OUT_OF_BAND: "the price is outside the band the curator allows around NAV",
  EXEC_DEVIATION: "the price was just pushed away from where it has been trading; wait until it holds",
  INTRA_BLOCK: "the price jumped inside this block (a sandwich pattern)",
  NOT_CONTAINED: "the range must cover the price, its recent memory and NAV",
  WIDTH: "the range is tighter or wider than the mandate allows",
  COOLDOWN: "the range was changed too recently",
  RATIO: "the active position is too large next to the base",
  CAP: "the vault is above its value cap",
  RANGE_STACKED: "an old range still holds liquidity",
  BASE_COVERAGE: "the base range no longer covers the band",
  BAD_ACTION: "this call isn't allowed to make that move",
};

/** "1e18", "2.5e17" or a plain non-negative integer -> bigint (BigInt() alone rejects scientific notation). */
export function parseUnits(x: string): bigint {
  const s = x.trim();
  const m = /^(\d+)(?:\.(\d+))?e(\d+)$/i.exec(s);
  if (!m) {
    if (!/^\d+$/.test(s)) throw new Error(`not a non-negative whole number: ${x}`);
    return BigInt(s);
  }
  const frac = m[2] ?? "";
  const exp = Number(m[3]) - frac.length;
  if (exp < 0) throw new Error(`not a whole number: ${x}`);
  return BigInt(m[1] + frac) * 10n ** BigInt(exp);
}

/** Turns the vault's logs from one setActive into a verdict (pure: unit-tested without a chain). */
export function verdictFromLogs(vault: Address, logs: readonly { address: Address; topics: readonly Hex[]; data: Hex }[], gasUsed = 0n): Verdict {
  for (const l of logs) {
    if (l.address.toLowerCase() !== vault.toLowerCase()) continue;
    let e: { eventName: string; args: Record<string, unknown> };
    try {
      e = decodeEventLog({ abi: VAULT, data: l.data, topics: l.topics as [Hex, ...Hex[]] }) as unknown as typeof e;
    } catch {
      continue;
    }
    if (e.eventName === "ActiveSet") {
      return { wouldApply: true, explanation: "the hook would accept this move: price, memory and NAV agree and the range covers them", gasUsed };
    }
    if (e.eventName === "PolicyViolationRejected") {
      const reason = REASONS[Number(e.args.reason)] ?? `reason ${String(e.args.reason)}`;
      const seen = { tick: Number(e.args.tick), prevClose: Number(e.args.prevClose), ema: Number(e.args.ema), navTick: Number(e.args.navTick) };
      return { wouldApply: false, reason, explanation: `refused: ${REASON_PLAIN[reason] ?? reason}`, seen, gasUsed };
    }
  }
  return { wouldApply: false, explanation: "no verdict event: the vault did not reach the hook", gasUsed };
}

/**
 * A range the mandate allows right now: it covers the price, the price memory and NAV with the mandate's margin,
 * centred on that span, within the width limits (aiming for `preferredWidth`). Undefined when no compliant range
 * exists (the three are too far apart: wait for the price to hold). Same bounds as the hook: floor(EMA) low,
 * ceil(EMA) (<= floor + 1) high.
 */
export function suggestRange(s: PoolState, m: MandateRules, preferredWidth = 40): { tickLower: number; tickUpper: number } | undefined {
  const lo = Math.min(s.tick, s.ema, s.navTick) - m.activeMarginTicks;
  const hi = Math.max(s.tick, s.ema + 1, s.navTick) + m.activeMarginTicks;
  const need = hi - lo + 1;
  if (need > m.maxActiveWidth) return undefined;
  const width = Math.min(m.maxActiveWidth, Math.max(m.minActiveWidth, need, preferredWidth));
  const tickLower = lo - Math.floor((width - need) / 2);
  return { tickLower, tickUpper: tickLower + width };
}

/** The pool state the hook will check against (ticks), read through the vault. */
export async function poolState(client: PublicClient, vault: Address): Promise<PoolState> {
  const [hook, id] = await hookAndPool(client, vault);
  const s = (await client.readContract({ address: hook, abi: HOOK, functionName: "snapshot", args: [id] })) as Record<string, unknown>;
  return {
    tick: Number(s.tick),
    prevClose: Number(s.prevClose),
    ema: Number(s.ema),
    navTick: Number(s.navTick),
    bandLo: Number(s.bandLo),
    bandHi: Number(s.bandHi),
    oracleFresh: Boolean(s.oracleFresh),
  };
}

/** The curator's rules for this vault's pool, from the hook. */
export async function mandateOf(client: PublicClient, vault: Address): Promise<MandateRules> {
  const [hook, id] = await hookAndPool(client, vault);
  const m = (await client.readContract({ address: hook, abi: HOOK, functionName: "getMandate", args: [id] })) as Record<string, unknown>;
  return {
    minActiveWidth: Number(m.minActiveWidth),
    maxActiveWidth: Number(m.maxActiveWidth),
    activeMarginTicks: Number(m.activeMarginTicks),
    maxActiveRatio: Number(m.maxActiveRatio),
    activeCooldownSec: Number(m.activeCooldown),
    maxExecDeviationBps: Number(m.maxExecDeviationBps),
    maxIntraBlockBps: Number(m.maxIntraBlockBps),
  };
}

async function hookAndPool(client: PublicClient, vault: Address): Promise<[Address, Hex]> {
  return Promise.all([
    client.readContract({ address: vault, abi: VAULT, functionName: "hook" }) as Promise<Address>,
    client.readContract({ address: vault, abi: VAULT, functionName: "poolId" }) as Promise<Hex>,
  ]);
}

/**
 * The most active liquidity this vault can put in [l, u) right now: 95% of what its idle tokens plus the current
 * active position can fund, and of the mandate's ratio cap against the base. A plan sized like this fails on
 * policy, never on funds.
 */
export async function maxLiquidity(client: PublicClient, vault: Address, l: number, u: number): Promise<bigint> {
  const [hook, id] = await hookAndPool(client, vault);
  const read = <T,>(functionName: string, args: readonly unknown[] = []) => client.readContract({ address: vault, abi: VAULT, functionName, args }) as Promise<T>;
  const [[bLiq, aLiq], aL, aU, bL, bU, key, pm, m] = await Promise.all([
    read<readonly [bigint, bigint]>("positions"),
    read<number>("activeL"),
    read<number>("activeU"),
    read<number>("baseL"),
    read<number>("baseU"),
    read<{ currency0: Address; currency1: Address }>("poolKey"),
    read<Address>("poolManager"),
    mandateOf(client, vault),
  ]);
  const [i0, i1] = await Promise.all(
    [key.currency0, key.currency1].map((t) => client.readContract({ address: t, abi: erc20Abi, functionName: "balanceOf", args: [vault] })),
  );
  const slot = (await client.readContract({ address: pm, abi: EXTSLOAD, functionName: "extsload", args: [numberToHex(BigInt(poolStateSlot(id)), { size: 32 })] })) as Hex;
  const sp = BigInt(slot) & ((1n << 160n) - 1n);
  const [r0, r1] = amountsForLiquidity(sp, aLiq, Number(aL), Number(aU));
  const fundable = liquidityForAmounts(sp, l, u, i0 + r0, i1 + r1);
  const pv = (liq: bigint, a: number, b: number) => client.readContract({ address: hook, abi: HOOK, functionName: "positionValue", args: [id, liq, a, b] }) as Promise<bigint>;
  const [baseVal, unit] = await Promise.all([pv(bLiq, Number(bL), Number(bU)), pv(10n ** 18n, l, u)]);
  const byRatio = unit === 0n ? 0n : (baseVal * 10n ** 18n) / unit / BigInt(m.maxActiveRatio);
  return ((fundable < byRatio ? fundable : byRatio) * 95n) / 100n;
}

/** Simulates `setActive(plan)` from the allocator's address and returns the hook's verdict. Sends nothing. */
export async function canRebalance(client: PublicClient, args: { vault: Address; allocator: Address; plan: Plan }): Promise<Verdict> {
  const { results } = await simulateCalls(client, {
    account: args.allocator,
    calls: [{ to: args.vault, abi: VAULT, functionName: "setActive", args: [args.plan] }],
  } as never);
  const r = results[0] as { status: string; logs?: { address: Address; topics: Hex[]; data: Hex }[]; gasUsed: bigint; error?: Error };
  if (r.status !== "success") {
    return { wouldApply: false, explanation: "the call itself would revert (not a policy refusal)", reverted: r.error?.message?.split("\n")[0], gasUsed: r.gasUsed };
  }
  return verdictFromLogs(args.vault, r.logs ?? [], r.gasUsed);
}

/**
 * One call for agents: check a range for a vault as its allocator would send it (liquidity capped to what the vault
 * can fund and the ratio allows, unless given), and return the pool state and the mandate with the verdict.
 */
export async function checkRange(
  client: PublicClient,
  a: { vault: Address; tickLower: number; tickUpper: number; liquidity?: bigint },
): Promise<{ pool: PoolState; plan: { tickLower: number; tickUpper: number; liquidity: bigint }; verdict: Verdict }> {
  const [allocator, pool, block] = await Promise.all([
    client.readContract({ address: a.vault, abi: VAULT, functionName: "allocator" }) as Promise<Address>,
    poolState(client, a.vault),
    client.getBlock(),
  ]);
  const liquidity = a.liquidity ?? (await maxLiquidity(client, a.vault, a.tickLower, a.tickUpper));
  const plan: Plan = { tickLower: a.tickLower, tickUpper: a.tickUpper, liquidity, expectedTick: pool.tick, maxTickSlippage: 50, deadline: block.timestamp + 600n };
  return { pool, plan: { tickLower: a.tickLower, tickUpper: a.tickUpper, liquidity }, verdict: await canRebalance(client, { vault: a.vault, allocator, plan }) };
}
