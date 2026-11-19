/**
 * Preflight: ask the pool before you sign. `canRebalance` simulates the allocator's `setActive(plan)` against the
 * live chain (eth_simulateV1, nothing is sent) and returns the hook's verdict, decoded from the vault's events:
 * would it apply, and if not, which rule refused it and with which numbers. For ALMs, bots and AI agents.
 */
import { decodeEventLog, type Abi, type Address, type Hex, type PublicClient } from "viem";
import { simulateCalls } from "viem/actions";
import { mandateVaultAbi, substrateMandateHookAbi } from "@substrate/abi";
import { REASONS } from "@substrate/adherence";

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

export interface Verdict {
  /** the move would be applied (ActiveSet) */
  wouldApply: boolean;
  /** the rule that refused it (PolicyViolationRejected), e.g. EXEC_DEVIATION */
  reason?: string;
  /** one sentence for a person or a model */
  explanation: string;
  /** what the hook saw (ticks) when it decided */
  seen?: { tick: number; prevClose: number; ema: number; navTick: number };
  /** the call itself reverted (not a policy refusal: e.g. not the allocator, deadline, slippage) */
  reverted?: string;
  gasUsed: bigint;
}

const VAULT = mandateVaultAbi as Abi;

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
      const seen = {
        tick: Number(e.args.tick),
        prevClose: Number(e.args.prevClose),
        ema: Number(e.args.ema),
        navTick: Number(e.args.navTick),
      };
      return { wouldApply: false, reason, explanation: `refused: ${REASON_PLAIN[reason] ?? reason}`, seen, gasUsed };
    }
  }
  return { wouldApply: false, explanation: "no verdict event: the vault did not reach the hook", gasUsed };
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

/** The pool state the hook will check against (ticks), read through the vault. */
export async function poolState(client: PublicClient, vault: Address): Promise<PoolState> {
  const [hook, id] = await Promise.all([
    client.readContract({ address: vault, abi: VAULT, functionName: "hook" }) as Promise<Address>,
    client.readContract({ address: vault, abi: VAULT, functionName: "poolId" }) as Promise<Hex>,
  ]);
  const s = (await client.readContract({ address: hook, abi: substrateMandateHookAbi as Abi, functionName: "snapshot", args: [id] })) as Record<string, unknown>;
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
