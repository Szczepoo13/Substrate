/**
 * MCP over HTTP (Streamable HTTP, stateless), so anyone can connect by URL: `pnpm --filter @substrate/preflight serve`
 * (PORT, default 3333), then point a client at http(s)://<host>/mcp. Read-only: no key on the server, nothing sent.
 * GET /health for uptime checks. Each request gets a fresh server, so instances scale horizontally.
 */
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createPublicClient, http } from "viem";
import { createServer, defaultConfig } from "./server.ts";

const cfg = defaultConfig();
const client = createPublicClient({ transport: http(cfg.rpcUrl) });
const PORT = Number(process.env.PORT ?? 3333);
const MAX_BODY = 64 * 1024;

function cors(res: ServerResponse) {
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
  res.setHeader("access-control-allow-headers", "content-type, mcp-protocol-version, mcp-session-id");
  res.setHeader("access-control-expose-headers", "mcp-session-id");
}

async function body(req: IncomingMessage): Promise<unknown> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY) throw new Error("body too large");
    chunks.push(c as Buffer);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
}

createHttpServer(async (req, res) => {
  cors(res);
  const path = new URL(req.url ?? "/", "http://x").pathname.replace(/\/+$/, "") || "/";
  try {
    if (req.method === "OPTIONS") return void res.writeHead(204).end();
    if (req.method === "GET" && path === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      return void res.end(JSON.stringify({ ok: true, name: "substrate-preflight", vault: cfg.defaultVault }));
    }
    if (path !== "/mcp") return void res.writeHead(404).end();
    if (req.method !== "POST") {
      res.writeHead(405, { allow: "POST" });
      return void res.end();
    }
    const server = createServer(cfg, client as never);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, await body(req));
  } catch (e) {
    if (res.headersSent) return void res.end(); // a stream already started: don't append a JSON body to it
    res.writeHead(400, { "content-type": "application/json" });
    res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32700, message: (e as Error).message }, id: null }));
  }
}).listen(PORT, () => console.log(`substrate-preflight MCP on http://0.0.0.0:${PORT}/mcp (read-only, ${cfg.rpcUrl})`));
