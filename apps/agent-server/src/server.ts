import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";
import { agentInputSchema, DEFAULT_MODEL, liveAgentPlan, replayPlan, type AgentResponse } from "@substrate/agent";
import { loadDotEnv } from "./env.ts";

export interface ServerOptions {
  /** undefined or empty => replay mode */
  apiKey?: string;
  model?: string;
  /** force replay even with a key */
  replay?: boolean;
  log?: (line: string) => void;
}

const MAX_BODY = 64 * 1024;

/** Only local pages (the dashboard on localhost) may call the server from a browser; it spends the LLM key. */
export function allowedOrigin(origin: string | undefined): string | undefined {
  if (!origin) return undefined;
  try {
    const h = new URL(origin).hostname;
    return h === "localhost" || h === "127.0.0.1" || h === "[::1]" ? origin : undefined;
  } catch {
    return undefined;
  }
}

function send(res: ServerResponse, status: number, body: unknown, origin?: string) {
  const headers: Record<string, string> = { "content-type": "application/json", vary: "origin" };
  const ok = allowedOrigin(origin);
  if (ok) {
    headers["access-control-allow-origin"] = ok;
    headers["access-control-allow-headers"] = "content-type";
    headers["access-control-allow-methods"] = "GET, POST, OPTIONS";
  }
  res.writeHead(status, headers);
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<string> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new Error("body too large");
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** The only process that holds the LLM key. Replay mode needs no key. */
export function createAgentServer(opts: ServerOptions = {}): Server {
  const mode: AgentResponse["mode"] = opts.replay || !opts.apiKey ? "replay" : "live";
  const model = opts.model ?? DEFAULT_MODEL;
  const log = opts.log ?? ((l: string) => console.log(l));

  return createServer(async (req, res) => {
    const started = Date.now();
    const done = (status: number, body: unknown, note = "") => {
      send(res, status, body, req.headers.origin);
      log(`${new Date().toISOString()} ${req.method} ${req.url} ${status} ${Date.now() - started}ms ${note}`.trim());
    };
    try {
      if (req.method === "OPTIONS") return done(204, {});
      if (req.method === "GET" && req.url === "/health") return done(200, { ok: true, mode, model: mode === "live" ? model : null });
      if (req.method === "POST" && req.url === "/plan") {
        let json: unknown;
        try {
          json = JSON.parse(await readBody(req));
        } catch (e) {
          return done(400, { error: `bad request: ${(e as Error).message}` });
        }
        const input = agentInputSchema.safeParse(json);
        if (!input.success) return done(400, { error: "invalid AgentInput", issues: input.error.issues });
        // a browser page from another origin must not be able to spend the key (CORS only hides the answer)
        if (mode === "live" && req.headers.origin && !allowedOrigin(req.headers.origin)) {
          return done(403, { error: "origin not allowed" });
        }
        const out = mode === "live" ? await liveAgentPlan(input.data, { apiKey: opts.apiKey, model }) : replayPlan(input.data);
        return done(200, out, `step=${input.data.step} mode=${out.mode} range=[${out.plan.tickLower},${out.plan.tickUpper})`);
      }
      return done(404, { error: "not found" });
    } catch (e) {
      return done(500, { error: (e as Error).message });
    }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  loadDotEnv();
  const port = Number(process.env.PORT ?? 8787);
  // loopback only by default: the process holds the LLM key. HOST=0.0.0.0 to expose it deliberately.
  const host = process.env.HOST ?? "127.0.0.1";
  const replay = process.env.REPLAY === "1";
  const apiKey = process.env.ANTHROPIC_API_KEY || undefined;
  const server = createAgentServer({ apiKey, replay, model: process.env.AGENT_MODEL || DEFAULT_MODEL });
  server.listen(port, host, () => {
    const mode = replay || !apiKey ? "replay" : "live";
    console.log(`agent-server listening on http://${host}:${port} (mode: ${mode})`);
  });
}
