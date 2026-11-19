/**
 * MCP over stdio, for a local client (Claude Desktop / Claude Code / any MCP client):
 *   { "mcpServers": { "substrate": { "command": "pnpm", "args": ["--dir", "<repo>", "--filter", "@substrate/preflight", "mcp"] } } }
 * Tools: pool_state, suggest_range, can_rebalance. Read-only (no key, no transaction).
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, defaultConfig } from "./server.ts";

await createServer(defaultConfig()).connect(new StdioServerTransport());
