import { test } from "node:test";
import assert from "node:assert/strict";
import type { Verdict } from "@adh/report-types.ts";
import { markersOf, type Model } from "../src/lib/view.ts";

const v = (o: Partial<Verdict>): Verdict =>
  ({ blockNumber: "10", timestamp: 0, txHash: "0x01", vault: "0x01", allocatorLabel: "range bot", mode: "ENFORCE", approved: true, tick: 0, prevClose: 0, ema: 0, navTick: 0, ...o }) as Verdict;

const model = (verdicts: Verdict[]) =>
  ({ report: { verdicts }, frameIndexOfBlock: (b: bigint | string) => Number(b) - 10 }) as unknown as Model;

test("one marker per frame, a rejection wins, rebases are not allocator moves", () => {
  const m = markersOf(
    model([
      v({ blockNumber: "10" }),
      v({ blockNumber: "10", allocatorLabel: "greedy MM", approved: false, reason: "WIDTH" }),
      v({ blockNumber: "12", approved: false, reason: "COOLDOWN", action: "REBASE" }),
      v({ blockNumber: "13", approved: false, reason: "RATIO" }),
      v({ blockNumber: "13" }),
    ]),
  );
  assert.deepEqual(
    m.map((x) => [x.idx, x.kind]),
    [
      [0, "rejected"],
      [3, "rejected"],
    ],
  );
});

test("twinExecuted only when the twin has the same allocator's move in that block", () => {
  const m = markersOf(
    model([
      v({ blockNumber: "10", approved: false, reason: "EXEC_DEVIATION", allocatorLabel: "AI agent" }),
      v({ blockNumber: "10", mode: "SHADOW", approved: false, reason: "EXEC_DEVIATION", allocatorLabel: "AI agent" }),
      v({ blockNumber: "11", approved: false, reason: "INTRA_BLOCK" }),
      v({ blockNumber: "11", mode: "SHADOW", allocatorLabel: "AI agent" }),
    ]),
  );
  assert.deepEqual(
    m.map((x) => [x.idx, x.twinExecuted]),
    [
      [0, true],
      [1, false],
    ],
  );
});
