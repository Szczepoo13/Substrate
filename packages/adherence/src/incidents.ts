/** `make incidents`: every replay in incidents.json through incident-replay.ts (ARBITRUM_RPC_URL for archive reads). */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

type Run = { name: string; pool: string; owner: string; from: number; to: number; nav: string; yield1?: string; marks: string[] };
const cfg = JSON.parse(readFileSync(new URL("../incidents.json", import.meta.url), "utf8")) as {
  split: number;
  runs: Run[];
  /** a recent case on a live vault (not an exploit), with its own split time */
  live?: { split: number; runs: Run[] };
};
const only = process.argv[2];
const all = [...cfg.runs.map((r) => ({ r, split: cfg.split })), ...(cfg.live?.runs ?? []).map((r) => ({ r, split: cfg.live!.split }))];
for (const { r, split } of all.filter((x) => !only || x.r.name === only)) {
  const args = ["tsx", "src/incident-replay.ts", "--name", r.name, "--pool", r.pool, "--owner", r.owner, "--from", String(r.from), "--to", String(r.to), "--nav", r.nav, "--mark", r.marks.join(","), "--split", String(split)];
  if (r.yield1) args.push("--yield1", r.yield1);
  execFileSync("npx", args, { stdio: "inherit", cwd: new URL("..", import.meta.url).pathname });
}
