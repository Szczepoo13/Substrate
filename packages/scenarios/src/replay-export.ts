/**
 * `make replay-export`: validates the recorded run, checks that the report it produces is the one the CLI prints,
 * and copies it into the static web build (apps/web/public/recordings/) for the public replay (no node needed).
 *   pnpm --filter @substrate/scenarios replay-export [path/to/recording.json]
 * Then: pnpm --filter @substrate/web build  (or deploy apps/web to Vercel; vercel.json is SPA-ready).
 */
import { copyFileSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { computeReport, formatReport, JsonLogSource, type Recording } from "@substrate/adherence";
import { validateRecording } from "./validate.ts";

const src = process.argv[2] ?? new URL("../recordings/demo.json", import.meta.url).pathname;
const rec = JSON.parse(readFileSync(src, "utf8")) as Recording;

const problems = validateRecording(rec);
if (problems.length) {
  console.error("recording is not replayable:\n  " + problems.slice(0, 10).join("\n  "));
  process.exit(1);
}

const report = await computeReport(new JsonLogSource(rec), rec.meta, rec.frames);
console.log(formatReport(report));

const outDir = new URL("../../../apps/web/public/recordings/", import.meta.url).pathname;
mkdirSync(outDir, { recursive: true });
copyFileSync(src, outDir + basename(src));
console.log(`\nexported ${basename(src)} (${(statSync(src).size / 1024).toFixed(0)} KiB, ${rec.frames.length} frames, ${rec.logs.length} logs) -> apps/web/public/recordings/`);
console.log("next: pnpm --filter @substrate/web build && npx vercel deploy apps/web --prod");
