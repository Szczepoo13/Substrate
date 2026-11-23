/** `make incidents`: every replay in incidents.json through incident-replay.ts (ARBITRUM_RPC_URL for archive reads). */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

type Run = {
  name: string;
  pool?: string;
  /** a Uniswap v4 pool id (the events come from the PoolManager) */
  v4?: string;
  owner: string;
  from: number;
  to: number;
  nav: string;
  navStep?: number;
  yield1?: string;
  logsRpc?: string;
  callRpc?: string;
  chunk?: number;
  marks: string[];
};
const cfg = JSON.parse(readFileSync(new URL("../incidents.json", import.meta.url), "utf8")) as {
  split: number;
  runs: Run[];
  /** a recent case on a live vault (not an exploit), with its own split time */
  live?: { split: number; runs: Run[] };
  /** an issuer's liquidity run by an operator, replayed over a window (no incident) */
  delegated?: { split: number; runs: Run[] };
};
const only = process.argv[2];
const all = [
  ...cfg.runs.map((r) => ({ r, split: cfg.split })),
  ...(cfg.live?.runs ?? []).map((r) => ({ r, split: cfg.live!.split })),
  ...(cfg.delegated?.runs ?? []).map((r) => ({ r, split: cfg.delegated!.split })),
];
for (const { r, split } of all.filter((x) => !only || x.r.name === only)) {
  const args = ["tsx", "src/incident-replay.ts", "--name", r.name, "--owner", r.owner, "--from", String(r.from), "--to", String(r.to), "--nav", r.nav, "--mark", r.marks.join(","), "--split", String(split)];
  if (r.v4) args.push("--v4", r.v4);
  else if (r.pool) args.push("--pool", r.pool);
  if (r.yield1) args.push("--yield1", r.yield1);
  if (r.navStep) args.push("--nav-step", String(r.navStep));
  if (r.logsRpc) args.push("--logs-rpc", r.logsRpc.startsWith("env:") ? (process.env[r.logsRpc.slice(4)] ?? "https://eth.drpc.org") : r.logsRpc);
  // an RPC URL may carry a key: the config names an environment variable instead ("env:NAME", from .env via make)
  const rpcOf = (x: string) => (x.startsWith("env:") ? (process.env[x.slice(4)] ?? "https://eth.drpc.org") : x);
  if (r.callRpc) args.push("--call-rpc", rpcOf(r.callRpc));
  if (r.chunk) args.push("--chunk", String(r.chunk));
  execFileSync("npx", args, { stdio: "inherit", cwd: new URL("..", import.meta.url).pathname });
}
