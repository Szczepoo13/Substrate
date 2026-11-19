import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Chain, type World, type WorldState } from "../src/lib/playground/engine.ts";
import { play, type Setup } from "../src/lib/playground/scenario.ts";

// the world contracts/test/unit/Playground.t.sol writes (PLAYGROUND_DUMP=1); the page loads the same files
const dir = new URL("../../../contracts/deployments/", import.meta.url);
const world = JSON.parse(readFileSync(new URL("playground-world.json", dir), "utf8")) as World;
const state = JSON.parse(readFileSync(new URL("playground-state.json", dir), "utf8")) as WorldState;

/** each preset's verdict, as Playground.t.sol pins it on the same bytecode */
const PRESETS: [string, Setup, boolean, string | undefined][] = [
  ["push, then rebalance next block", { pushBps: 28, when: "next", range: "cover" }, false, "EXEC_DEVIATION"],
  ["sandwich in one block", { pushBps: 28, when: "same", range: "cover" }, false, "INTRA_BLOCK"],
  ["price held 10 min", { pushBps: 28, when: "10min", range: "cover" }, false, "EXEC_DEVIATION"],
  ["price held 30 min", { pushBps: 28, when: "30min", range: "cover" }, true, undefined],
  ["push past the band", { pushBps: 40, when: "next", range: "cover" }, false, "OUT_OF_BAND"],
  ["chase the price", { pushBps: 28, when: "30min", range: "chase" }, false, "NOT_CONTAINED"],
  ["calm market", { pushBps: 0, when: "next", range: "cover" }, true, undefined],
];

for (const [name, setup, approved, reason] of PRESETS) {
  test(`in-page EVM matches forge: ${name}`, async () => {
    const chain = await Chain.create(world, state);
    const r = await play(chain, world, setup);
    assert.equal(r.approved, approved, `approved (${r.reason ?? "none"})`);
    assert.equal(r.reason, reason);
    assert.equal(r.twinExecuted, true, "the twin executes every move");
    assert.ok(r.calls > 0 && r.gas > 0n);
  });
}
