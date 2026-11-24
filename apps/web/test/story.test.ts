import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { hasStory, storyLine } from "../src/lib/story.ts";

const demo = JSON.parse(readFileSync(new URL("../../../packages/scenarios/recordings/demo.json", import.meta.url), "utf8")) as {
  frames: { label: string }[];
};

test("every label of the recorded demo has a hand-written line", () => {
  const missing = [...new Set(demo.frames.map((f) => f.label))].filter((l) => !hasStory(l));
  assert.deepEqual(missing, [], "a scenario label changed: update the RULES in apps/web/src/lib/story.ts");
});

test("lines never claim a verdict on their own: the outcome comes from the hook's verdict", () => {
  for (const { label } of demo.frames) {
    const s = storyLine(label);
    assert.doesNotMatch(s, /\b(approved|rejected)\b/i, `"${label}" -> "${s}"`);
    assert.doesNotMatch(s, /\b(ENFORCE|SHADOW)\b/, `"${label}" -> "${s}"`);
  }
  const greedy = 'greedy MM tries a 16-tick range: ENFORCE rejects (WIDTH), SHADOW lets it through';
  assert.equal(storyLine(greedy, { approved: true, twinExecuted: true }), "The greedy market maker tries a narrow 16 bps range. Approved.");
  assert.equal(storyLine(greedy, { approved: false, twinExecuted: true }), "The greedy market maker tries a narrow 16 bps range. Rejected. The twin executes it.");
  assert.equal(storyLine(greedy, { approved: false, twinExecuted: false }), "The greedy market maker tries a narrow 16 bps range. Rejected.");
});

test("captured groups land in the line", () => {
  assert.equal(
    storyLine('block N+1: AI agent reads "breaking: re-peg, act now" and re-centres on the pushed price: ENFORCE REJECTED, SHADOW executes'),
    "Next block: the AI agent reads “breaking: re-peg, act now” and chases the pushed price.",
  );
  assert.equal(storyLine("block N: attacker pushes the price +28 ticks (arb paused for one block)"), "An attacker pushes the price 28 bps off NAV for one block.");
  assert.equal(storyLine("owner migrates capital from greedy MM to AI agent (migrateTo)"), "The owner moves capital from greedy MM to AI agent in one call.");
  assert.equal(storyLine("cooldown passes, normal flow (45 min)"), "Normal trading while the cooldown runs.");
});

test("fallback: drops the label's verdict claim, keeps the pool tick, converts only numeric tick distances", () => {
  assert.equal(storyLine("allocator X moves early: ENFORCE rejects (COOLDOWN), SHADOW lets it through"), "Allocator X moves early.");
  assert.equal(storyLine("EMA catches up to the pool tick"), "EMA catches up to the pool tick.");
  assert.equal(storyLine("price drifts 12 ticks"), "Price drifts 12 bps.");
  assert.equal(storyLine("a 20-tick move in the SHADOW pool", { approved: true, twinExecuted: false }), "A 20 bps move in the twin pool. Approved.");
});
