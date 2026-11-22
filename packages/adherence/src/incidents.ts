/** `make incidents`: every replay in incidents.json through incident-replay.ts (ARBITRUM_RPC_URL for archive reads). */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const cfg = JSON.parse(readFileSync(new URL("../incidents.json", import.meta.url), "utf8")) as {
  split: number;
  runs: { name: string; pool: string; owner: string; from: number; to: number; nav: string; yield1?: string; marks: string[] }[];
};
const only = process.argv[2];
for (const r of cfg.runs.filter((x) => !only || x.name === only)) {
  const args = ["tsx", "src/incident-replay.ts", "--name", r.name, "--pool", r.pool, "--owner", r.owner, "--from", String(r.from), "--to", String(r.to), "--nav", r.nav, "--mark", r.marks.join(","), "--split", String(cfg.split)];
  if (r.yield1) args.push("--yield1", r.yield1);
  execFileSync("npx", args, { stdio: "inherit", cwd: new URL("..", import.meta.url).pathname });
}
