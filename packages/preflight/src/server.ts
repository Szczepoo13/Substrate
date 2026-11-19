/**
 * The MCP server definition, shared by the stdio entry (`mcp.ts`, for a local client) and the HTTP entry (`http.ts`,
 * for anyone to connect to by URL). Read-only: it reads the chain and simulates; it never holds a key or sends a tx.
 */
import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { createPublicClient, http, isAddress, type Address, type PublicClient } from "viem";
import { checkRange, mandateOf, parseUnits, poolState, suggestRange } from "./index.ts";

export interface ServerConfig {
  rpcUrl: string;
  /** the vault used when a tool call doesn't name one (the demo's AI-agent vault on Unichain Sepolia) */
  defaultVault: Address;
}

export function defaultConfig(): ServerConfig {
  const file = process.env.DEPLOYMENTS ?? new URL("../../../contracts/deployments/unichain-sepolia.json", import.meta.url).pathname;
  const d = JSON.parse(readFileSync(file, "utf8")) as { setup: { enforceVaults: Address[] } };
  return { rpcUrl: process.env.RPC_URL ?? "https://unichain-sepolia-rpc.publicnode.com", defaultVault: d.setup.enforceVaults[1] };
}

const json = (o: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(o, (_, x) => (typeof x === "bigint" ? x.toString() : x), 2) }],
});

export function createServer(cfg: ServerConfig, client: PublicClient = createPublicClient({ transport: http(cfg.rpcUrl) })): McpServer {
  const server = new McpServer({ name: "substrate-preflight", version: "0.2.0" });
  const vaultArg = z.string().optional().describe("the vault the allocator manages (default: the demo's AI-agent vault on Unichain Sepolia)");
  const pick = (v?: string): Address => {
    if (v && !isAddress(v)) throw new Error(`not an address: ${v}`);
    return (v ?? cfg.defaultVault) as Address;
  };

  server.registerTool(
    "pool_state",
    {
      title: "Pool state and the curator's rules",
      description:
        "What the hook will check a rebalance against, read from the chain: the pool tick, the last block's close, the hook's " +
        "price memory (EMA), NAV and the allowed band [bandLo, bandHi), plus this pool's mandate (allowed range width, margin, " +
        "ratio, cooldown, deviation limits). Read-only.",
      inputSchema: { vault: vaultArg },
    },
    async ({ vault }) => {
      const v = pick(vault);
      const [pool, mandate] = await Promise.all([poolState(client, v), mandateOf(client, v)]);
      return json({ vault: v, pool, mandate });
    },
  );

  server.registerTool(
    "suggest_range",
    {
      title: "A range the mandate allows right now",
      description:
        "Proposes an active range that covers the price, the price memory and NAV with the mandate's margin and fits its width " +
        "limits, sized to what the vault can fund and the mandate's ratio, and checks it with a simulation. If no compliant range " +
        "exists, it says so: the price was pushed away from its memory and the allocator should wait.",
      inputSchema: { vault: vaultArg, preferredWidth: z.number().int().positive().optional().describe("aim for this width in ticks (default 40)") },
    },
    async ({ vault, preferredWidth }) => {
      const v = pick(vault);
      const [pool, mandate] = await Promise.all([poolState(client, v), mandateOf(client, v)]);
      const r = suggestRange(pool, mandate, preferredWidth);
      if (!r) return json({ vault: v, pool, mandate, range: null, advice: "no compliant range now: the price, its memory and NAV are too far apart; wait for the price to hold" });
      return json({ vault: v, mandate, ...(await checkRange(client, { vault: v, ...r })) });
    },
  );

  server.registerTool(
    "can_rebalance",
    {
      title: "Would the pool accept this rebalance?",
      description:
        "Simulates the allocator's setActive on the live chain (nothing is sent) and returns the hook's verdict: wouldApply, the " +
        "refusing rule and a plain explanation, plus what the hook saw. Liquidity defaults to the most the vault can fund within " +
        "the mandate's ratio. Call pool_state or suggest_range first to choose the range.",
      inputSchema: {
        vault: vaultArg,
        tickLower: z.number().int().describe("lower tick of the proposed active range"),
        tickUpper: z.number().int().describe("upper tick (exclusive)"),
        liquidity: z.string().optional().describe('liquidity units, e.g. "1e18" or "1000000000000000000" (default: the fundable maximum)'),
      },
    },
    async ({ vault, tickLower, tickUpper, liquidity }) =>
      json(await checkRange(client, { vault: pick(vault), tickLower, tickUpper, liquidity: liquidity === undefined ? undefined : parseUnits(liquidity) })),
  );

  return server;
}
