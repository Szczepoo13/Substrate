import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Chain, type WorldState } from "../src/lib/playground/engine.ts";
import { play, type Setup } from "../src/lib/playground/scenario.ts";
import { DEFAULT_RULES, withMandate, type BuilderWorld, type PriceRules } from "../src/lib/playground/custom.ts";
import { BUILDER_FILES, scoreRules } from "../src/lib/builder.ts";
import type { BuilderInput } from "../../../packages/adherence/src/builder-input.ts";

const dir = new URL("../../../contracts/deployments/", import.meta.url);
const world = JSON.parse(readFileSync(new URL("playground-world.json", dir), "utf8")) as BuilderWorld;
const state = JSON.parse(readFileSync(new URL("playground-state.json", dir), "utf8")) as WorldState;

async function onContracts(rules: PriceRules, setup: Setup) {
  const chain = await Chain.create(world, state);
  const w = await withMandate(chain, world, rules);
  return play(chain, w, setup);
}

// a pool registered with the demo's own rules behaves as the world's pool does (playground.test.ts, Playground.t.sol)
const SCENES: [string, Setup, boolean, string | undefined][] = [
  ["push, then rebalance next block", { pushBps: 28, when: "next", range: "cover" }, false, "EXEC_DEVIATION"],
  ["sandwich in one block", { pushBps: 28, when: "same", range: "cover" }, false, "INTRA_BLOCK"],
  ["price held 30 min", { pushBps: 28, when: "30min", range: "cover" }, true, undefined],
  ["calm market", { pushBps: 0, when: "next", range: "cover" }, true, undefined],
];

for (const [name, setup, approved, reason] of SCENES) {
  test(`builder pool with the demo's rules: ${name}`, async () => {
    const r = await onContracts(DEFAULT_RULES, setup);
    assert.equal(r.approved, approved, `approved (${r.reason ?? "none"})`);
    assert.equal(r.reason, reason);
    assert.equal(r.twinExecuted, true);
  });
}

test("builder pool: a band of 20 bps refuses a 28 bps push by the band", async () => {
  const r = await onContracts({ ...DEFAULT_RULES, maxDiscountBps: 20 }, { pushBps: 28, when: "next", range: "cover" });
  assert.equal(r.approved, false);
  assert.equal(r.reason, "OUT_OF_BAND");
});

test("builder pool: a loose memory rule lets push-then-rebalance through", async () => {
  const r = await onContracts({ ...DEFAULT_RULES, maxExecDeviationBps: 40 }, { pushBps: 28, when: "next", range: "cover" });
  assert.equal(r.approved, true, `refused ${r.reason}`);
});

// every slider at its loosest: the attacks get through, and no scene fails on the vault's funds (0xe450d38c)
const LOOSE: PriceRules = { maxDiscountBps: 2000, premiumTolBps: 2000, maxExecDeviationBps: 5000, maxIntraBlockBps: 5000 };
for (const [name, setup] of SCENES) {
  test(`builder pool with every rule loosened: ${name} executes`, async () => {
    const r = await onContracts(LOOSE, setup);
    assert.equal(r.approved, true, `refused ${r.reason}`);
    assert.equal(r.twinExecuted, true);
  });
}

test("builder on real history: the published counts at the published rules", () => {
  const inputs: Record<string, BuilderInput> = {};
  for (const f of BUILDER_FILES) inputs[f] = JSON.parse(readFileSync(new URL(`../../../packages/adherence/data/builder/${f}.json`, import.meta.url), "utf8"));
  const r = scoreRules(inputs, DEFAULT_RULES);
  assert.deepEqual([r.honest.held, r.honest.moves], [0, 292], "Mandate Replay: 0 of 292");
  assert.deepEqual([r.gamma.refused, r.gamma.marks], [32, 32], "Gamma: 32 of 32 refused");
  assert.deepEqual([r.gamma.held, r.gamma.moves], [30, 263], "Gamma's ordinary work: 10 + 0 + 0 + 20 held back");
});
