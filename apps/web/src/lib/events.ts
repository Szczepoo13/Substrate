import { decodeEventLog, type Abi, type Address, type Hex } from "viem";
import { mandateVaultAbi, navOracleAbi, poolFactoryAbi, rebaseTriggerAbi, substrateMandateHookAbi } from "@substrate/abi";
import type { ChainLog } from "@adh/types.ts";

export interface DecodedEvent {
  name: string;
  args: Record<string, unknown>;
  address: Address;
  blockNumber: bigint;
  logIndex: number;
  txHash: Hex;
}

const ABIS: Abi[] = [mandateVaultAbi as Abi, substrateMandateHookAbi as Abi, navOracleAbi as Abi, poolFactoryAbi as Abi, rebaseTriggerAbi as Abi];

/** Decodes every log one of our ABIs knows; unknown logs (PoolManager Swap, ERC20 Transfer, ...) are skipped. */
export function decodeAll(logs: ChainLog[]): DecodedEvent[] {
  const out: DecodedEvent[] = [];
  for (const l of logs) {
    if (!l.topics.length) continue;
    for (const abi of ABIS) {
      try {
        const d = decodeEventLog({ abi, data: l.data, topics: l.topics as [Hex, ...Hex[]] });
        out.push({
          name: String(d.eventName),
          args: (d.args ?? {}) as Record<string, unknown>,
          address: l.address,
          blockNumber: l.blockNumber,
          logIndex: l.logIndex,
          txHash: l.transactionHash,
        });
        break;
      } catch {
        // not this ABI
      }
    }
  }
  out.sort((a, b) => (a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1));
  return out;
}

export const num = (v: unknown): number => (typeof v === "bigint" ? Number(v) : Number(v ?? 0));
export const str = (v: unknown): string => (typeof v === "bigint" ? v.toString() : String(v ?? ""));
