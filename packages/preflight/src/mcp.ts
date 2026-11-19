/**
 * MCP server (stdio): lets an AI agent ask a Substrate pool whether a rebalance would pass, before it signs anything.
 * Tools: `pool_state` (what the hook will check against) and `can_rebalance` (simulate the move, get the verdict).
 * Read-only: no key, no transaction. Defaults to the live Unichain Sepolia deployment.
 *
 *   { "mcpServers": { "substrate": { "command": "pnpm", "args": ["--dir", "<repo>", "--filter", "@substrate/preflight", "mcp"] } } }
 */
import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { createPublicClient, http, isAddress, type Address } from "viem";
import { mandateVaultAbi } from "@substrate/abi";
import { canRebalance, poolState } from "./index.ts";

const file = process.env.DEPLOYMENTS ?? new URL("../../../contracts/deployments/unichain-sepolia.json", import.meta.url).pathname;
const d = JSON.parse(readFileSync(file, "utf8")) as { setup: { enforceVaults: Address[] } };
const client = createPublicClient({ transport: http(process.env.RPC_URL ?? "https://unichain-sepolia-rpc.publicnode.com") });
const DEFAULT_VAULT = d.setup.enforceVaults[1];

const vaultArg = z.string().optional().describe("the vault the allocator manages (defaults to the demo's AI-agent vault)");
const pick = (v?: string): Address => {
  if (v && !isAddress(v)) throw new Error(`not an address: ${v}`);
  return (v ?? DEFAULT_VAULT) as Address;
};
const text = (o: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(o, (_, x) => (typeof x === "bigint" ? x.toString() : x), 2) }] });

const server = new McpServer({ name: "substrate-preflight", version: "0.1.0" });

server.registerTool(
  "pool_state",
  {
    title: "Pool state the hook checks against",
    description:
      "Current pool tick, last block's close, the hook's price memory (EMA), NAV tick and the allowed band [bandLo, bandHi). " +
      "A range must cover tick, memory and NAV with 5 ticks of margin, be 30-60 ticks wide, and the last close must be within 5 ticks of the memory.",
    inputSchema: { vault: vaultArg },
  },
  async ({ vault }) => text(await poolState(client, pick(vault))),
);

server.registerTool(
  "can_rebalance",
  {
    title: "Would the pool accept this rebalance?",
    description:
      "Simulates the allocator's setActive(plan) on the live chain (nothing is sent) and returns the hook's verdict: " +
      "wouldApply, the refusing rule and a plain explanation. Call pool_state first to choose the range.",
    inputSchema: {
      vault: vaultArg,
      tickLower: z.number().int().describe("lower tick of the proposed active range"),
      tickUpper: z.number().int().describe("upper tick (exclusive)"),
      liquidity: z.string().optional().describe("liquidity units as a decimal string (default 1e18)"),
    },
  },
  async ({ vault, tickLower, tickUpper, liquidity }) => {
    const v = pick(vault);
    const [allocator, s, block] = await Promise.all([
      client.readContract({ address: v, abi: mandateVaultAbi, functionName: "allocator" }) as Promise<Address>,
      poolState(client, v),
      client.getBlock(),
    ]);
    const verdict = await canRebalance(client, {
      vault: v,
      allocator,
      plan: { tickLower, tickUpper, liquidity: BigInt(liquidity ?? "1000000000000000000"), expectedTick: s.tick, maxTickSlippage: 50, deadline: block.timestamp + 600n },
    });
    return text({ pool: s, plan: { tickLower, tickUpper }, ...verdict });
  },
);

await server.connect(new StdioServerTransport());
