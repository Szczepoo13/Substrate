/** Connects to the HTTP MCP server like any remote client would, lists the tools and calls each one. */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const url = new URL(process.argv[2] ?? "http://127.0.0.1:3333/mcp");
const client = new Client({ name: "smoke", version: "0" });
await client.connect(new StreamableHTTPClientTransport(url));
const { tools } = await client.listTools();
console.log("tools:", tools.map((t) => t.name).join(", "));
for (const [name, args] of [
  ["pool_state", {}],
  ["suggest_range", {}],
  ["can_rebalance", { tickLower: 2295, tickUpper: 2307, liquidity: "1e18" }],
] as const) {
  const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[] };
  const o = JSON.parse(r.content[0].text);
  const v = o.verdict;
  console.log(name.padEnd(14), v ? `${v.wouldApply ? "would apply" : `refused ${v.reason ?? ""}`} [${o.plan.tickLower}, ${o.plan.tickUpper})` : `tick ${o.pool.tick}, memory ${o.pool.ema}, NAV ${o.pool.navTick}, width ${o.mandate.minActiveWidth}-${o.mandate.maxActiveWidth}`);
}
await client.close();
