/**
 * A tiny chain in the page: @ethereumjs/evm running the real compiled bytecode (the canonical v4 PoolManager from
 * hookmate, both SubstrateMandateHook instances, the vaults, mock USDe/sUSDe), loaded from the world the Foundry
 * test `test/unit/Playground.t.sol` builds. Blocks and time are ours to set; every call is a real EVM execution.
 */
import { createEVM, type EVM } from "@ethereumjs/evm";
import { Common, Hardfork, Mainnet } from "@ethereumjs/common";
import { SimpleStateManager } from "@ethereumjs/statemanager";
import { bytesToHex, createAccount, createAddressFromString, createZeroAddress, hexToBytes, unpadBytes } from "@ethereumjs/util";
import { decodeFunctionResult, encodeFunctionData, type Abi, type Address, type Hex } from "viem";

export interface World {
  blockNumber: number;
  timestamp: number;
  poolManager: Address;
  enforceHook: Address;
  shadowHook: Address;
  enforceVault: Address;
  shadowVault: Address;
  swapper: Address;
  trader: Address;
  allocator: Address;
  currency0: Address;
  currency1: Address;
  fee: number;
  tickSpacing: number;
  enforcePoolId: Hex;
  shadowPoolId: Hex;
}

export type WorldState = Record<string, { code: Hex; nonce: number; storage: Record<string, Hex> }>;

export interface RawLog {
  address: Address;
  topics: Hex[];
  data: Hex;
}

export interface CallResult {
  ok: boolean;
  logs: RawLog[];
  returnData: Hex;
  gas: bigint;
}

/** a log with where it happened, for tests that replay a run off-chain */
export interface ChainLog extends RawLog {
  block: bigint;
  ts: bigint;
  logIndex: number;
  tx: number;
}

export class Chain {
  calls = 0;
  gas = 0n;
  /** set to keep every log of every state-changing call (tests) */
  record = false;
  readonly recorded: ChainLog[] = [];
  private constructor(
    private evm: EVM,
    public number: bigint,
    public time: bigint,
  ) {}

  static async create(world: World, state: WorldState): Promise<Chain> {
    const common = new Common({ chain: Mainnet, hardfork: Hardfork.Cancun });
    const sm = new SimpleStateManager();
    for (const [addr, acc] of Object.entries(state)) {
      const a = createAddressFromString(addr);
      await sm.putAccount(a, createAccount({ nonce: BigInt(acc.nonce ?? 0), balance: 0n }));
      if (acc.code && acc.code !== "0x") await sm.putCode(a, hexToBytes(acc.code));
      for (const [slot, value] of Object.entries(acc.storage ?? {})) {
        const v = unpadBytes(hexToBytes(value));
        if (v.length) await sm.putStorage(a, hexToBytes(slot as Hex), v);
      }
    }
    const evm = await createEVM({ common, stateManager: sm });
    return new Chain(evm, BigInt(world.blockNumber), BigInt(world.timestamp));
  }

  /** a new block `secs` later (default: mainnet's 12 s) */
  advance(blocks = 1, secs = 12) {
    this.number += BigInt(blocks);
    this.time += BigInt(secs);
  }

  private block() {
    return {
      header: {
        number: this.number,
        coinbase: createZeroAddress(),
        timestamp: this.time,
        difficulty: 0n,
        prevRandao: new Uint8Array(32),
        gasLimit: 60_000_000n,
        baseFeePerGas: 0n,
        getBlobGasPrice: () => 1n,
      },
    };
  }

  private async exec(from: Address, to: Address, data: Hex): Promise<CallResult> {
    const caller = createAddressFromString(from);
    const r = await this.evm.runCall({
      caller,
      origin: caller,
      to: createAddressFromString(to),
      data: hexToBytes(data),
      gasLimit: 30_000_000n,
      block: this.block() as never,
    });
    const e = r.execResult;
    return {
      ok: !e.exceptionError,
      returnData: bytesToHex(e.returnValue) as Hex,
      gas: e.executionGasUsed,
      logs: (e.logs ?? []).map(([a, topics, d]) => ({
        address: bytesToHex(a) as Address,
        topics: topics.map((t) => bytesToHex(t) as Hex),
        data: bytesToHex(d) as Hex,
      })),
    };
  }

  /** A state-changing call in the current block (no signature needed: we pick the sender). */
  async send(from: Address, to: Address, abi: Abi, functionName: string, args: readonly unknown[]): Promise<CallResult> {
    const r = await this.exec(from, to, encodeFunctionData({ abi, functionName, args } as never));
    this.calls++;
    this.gas += r.gas;
    if (!r.ok) throw new Error(`${functionName} reverted: ${r.returnData.slice(0, 10)}`);
    if (this.record) {
      let i = this.recorded.filter((l) => l.block === this.number).length;
      for (const l of r.logs) this.recorded.push({ ...l, block: this.number, ts: this.time, logIndex: i++, tx: this.calls });
    }
    return r;
  }

  async read<T>(to: Address, abi: Abi, functionName: string, args: readonly unknown[] = []): Promise<T> {
    const r = await this.exec("0x0000000000000000000000000000000000000001", to, encodeFunctionData({ abi, functionName, args } as never));
    if (!r.ok) throw new Error(`${functionName} reverted`);
    return decodeFunctionResult({ abi, functionName, data: r.returnData } as never) as T;
  }
}
