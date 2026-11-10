import type { PublicClient } from "viem";
import type { ChainLog, LogFilter, LogSource, Recording, SerializedLog } from "./types.ts";

/** Reads logs from a live node through viem. */
export class LiveLogSource implements LogSource {
  private ts = new Map<bigint, number>();
  constructor(private client: PublicClient) {}

  async getLogs(filter: LogFilter): Promise<ChainLog[]> {
    const logs = await this.client.request({
      method: "eth_getLogs",
      params: [
        {
          address: filter.address,
          fromBlock: filter.fromBlock !== undefined ? `0x${filter.fromBlock.toString(16)}` : "earliest",
          toBlock: filter.toBlock !== undefined ? `0x${filter.toBlock.toString(16)}` : "latest",
        },
      ],
    } as never);
    return (logs as unknown as RawRpcLog[]).map((l) => ({
      address: l.address,
      topics: l.topics,
      data: l.data,
      blockNumber: BigInt(l.blockNumber),
      logIndex: Number(l.logIndex),
      transactionHash: l.transactionHash,
    }));
  }

  async getBlockTimestamp(n: bigint): Promise<number> {
    const hit = this.ts.get(n);
    if (hit !== undefined) return hit;
    const b = await this.client.getBlock({ blockNumber: n });
    const t = Number(b.timestamp);
    this.ts.set(n, t);
    return t;
  }
}

interface RawRpcLog {
  address: `0x${string}`;
  topics: `0x${string}`[];
  data: `0x${string}`;
  blockNumber: `0x${string}`;
  logIndex: `0x${string}`;
  transactionHash: `0x${string}`;
}

/** Reads logs from a recording (public replay, tests, CLI on a saved run). */
export class JsonLogSource implements LogSource {
  private logs: ChainLog[];
  private ts: Map<string, number>;
  constructor(rec: Pick<Recording, "logs" | "blocks">) {
    this.logs = rec.logs.map(deserializeLog);
    this.ts = new Map(rec.blocks.map((b) => [b.number, b.timestamp]));
  }

  async getLogs(filter: LogFilter): Promise<ChainLog[]> {
    const addrs = filter.address
      ? new Set((Array.isArray(filter.address) ? filter.address : [filter.address]).map((a) => a.toLowerCase()))
      : undefined;
    return this.logs.filter(
      (l) =>
        (!addrs || addrs.has(l.address.toLowerCase())) &&
        (filter.fromBlock === undefined || l.blockNumber >= filter.fromBlock) &&
        (filter.toBlock === undefined || l.blockNumber <= filter.toBlock),
    );
  }

  async getBlockTimestamp(n: bigint): Promise<number> {
    const t = this.ts.get(n.toString());
    if (t === undefined) throw new Error(`no timestamp for block ${n}`);
    return t;
  }
}

export function serializeLog(l: ChainLog): SerializedLog {
  return { ...l, blockNumber: l.blockNumber.toString() };
}

export function deserializeLog(l: SerializedLog): ChainLog {
  return { ...l, blockNumber: BigInt(l.blockNumber) };
}
