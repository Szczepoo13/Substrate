#!/usr/bin/env -S npx tsx
/**
 * substrate-adherence: leaderboard + "$ blocked" from a recording or a live node.
 *   tsx src/cli.ts --recording ../scenarios/recordings/demo.json
 *   tsx src/cli.ts --live --rpc http://127.0.0.1:8545 --recording ../scenarios/recordings/demo.json
 *     (--live: meta + frames from the file, logs from the node)
 *   add --json for machine output
 */
import { readFileSync } from "node:fs";
import { createPublicClient, http } from "viem";
import { computeReport } from "./report.ts";
import { JsonLogSource, LiveLogSource } from "./logsource.ts";
import type { Recording } from "./types.ts";
import { formatReport } from "./format.ts";

const args = process.argv.slice(2);
const flag = (n: string) => args.includes(n);
const opt = (n: string, d?: string) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : d;
};

const recPath = opt("--recording", new URL("../../scenarios/recordings/demo.json", import.meta.url).pathname)!;
const rec = JSON.parse(readFileSync(recPath, "utf8")) as Recording;
const source = flag("--live")
  ? new LiveLogSource(createPublicClient({ transport: http(opt("--rpc", "http://127.0.0.1:8545")) }) as never)
  : new JsonLogSource(rec);

// live: read logs from the run's first frame, never from genesis (the fork's PoolManager has all of mainnet)
const start = rec.startBlock ?? rec.logs.reduce<string | undefined>((m, l) => (m === undefined || BigInt(l.blockNumber) < BigInt(m) ? l.blockNumber : m), undefined);
const fromBlock = flag("--live") && start !== undefined ? BigInt(start) : undefined;
const report = await computeReport(source, rec.meta, rec.frames, { fromBlock });
if (flag("--json")) console.log(JSON.stringify(report, null, 2));
else console.log(formatReport(report));
