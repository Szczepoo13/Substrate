import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { scoreMandate, type BuilderInput } from "../src/builder-input.ts";
import type { ReplayMandate } from "../src/mandate-replay.ts";

const data = (f: string) => new URL(`../data/${f}`, import.meta.url).pathname;
const load = <T>(f: string) => JSON.parse(readFileSync(data(f), "utf8")) as T;

/** the price rules the published replays use (lp-replay.ts LST_MANDATE, incident-replay.ts PRICE_RULES_MANDATE) */
const PRICE: ReplayMandate = {
  maxDiscountBps: 30,
  premiumTolBps: 10,
  maxExecDeviationBps: 5,
  maxIntraBlockBps: 10,
  minActiveWidth: 1,
  maxActiveWidth: 1_000_000,
  activeMarginTicks: 0,
  activeCooldownSec: 0,
  baseDriftTicks: 10,
  maxActiveRatio: 12,
  maxLpValue: (1n << 128n) - 1n,
  emaTauSec: 600,
  maxMovePerSecQ: 2 ** 31,
  maxOracleAgeSec: 86_400,
};

const have = existsSync(data("builder/lp-replay-wsteth.json"));

test("the builder reproduces the Mandate Replay of the real wstETH/WETH managers", { skip: !have && "run make lp-replay first" }, () => {
  const input = load<BuilderInput>("builder/lp-replay-wsteth.json");
  for (const [file, m] of [
    ["lp-replay-wsteth.json", PRICE],
    ["lp-replay-wsteth-exec1-intra1.json", { ...PRICE, maxExecDeviationBps: 1, maxIntraBlockBps: 1 }],
    ["lp-replay-wsteth-exec2-intra3.json", { ...PRICE, maxExecDeviationBps: 2, maxIntraBlockBps: 3 }],
  ] as const) {
    const published = load<{ totals: { moves: number; heldByPriceRules: number } }>(file).totals;
    const s = scoreMandate(input, m);
    assert.equal(s.moves, published.moves, `${file}: moves`);
    assert.equal(s.held, published.heldByPriceRules, `${file}: held back`);
  }
});

test("the builder reproduces every incident replay: the attack refused, the ordinary work held back", { skip: !have && "run make incidents first" }, () => {
  for (const name of ["gamma-gdai-dai", "gamma-camelot-usdt-usdce", "gamma-ramses-usdc-usdce", "gamma-camelot-wsteth-weth", "arrakis-syrupusdc-usdc-v4"]) {
    const input = load<BuilderInput>(`builder/${name}.json`);
    const published = load<{ incident: { moves: number; refused: number }; ordinary: { moves: number; heldBack: number; reasons: Record<string, number> } }>(`incidents/${name}.json`);
    const s = scoreMandate(input, PRICE);
    assert.equal(s.marks, published.incident.moves, `${name}: attack moves`);
    assert.equal(s.refused, published.incident.refused, `${name}: attack refused`);
    assert.equal(s.moves, published.ordinary.moves, `${name}: ordinary moves`);
    assert.equal(s.held, published.ordinary.heldBack, `${name}: ordinary held back`);
    assert.deepEqual(s.byReason, published.ordinary.reasons, `${name}: reasons`);
  }
});

test("rules loose enough for Gamma's push (it moved the price over 2000 bps inside one block) let the attack through", { skip: !have && "run make incidents first" }, () => {
  const input = load<BuilderInput>("builder/gamma-gdai-dai.json");
  const loose = scoreMandate(input, { ...PRICE, maxDiscountBps: 5000, premiumTolBps: 5000, maxExecDeviationBps: 5000, maxIntraBlockBps: 5000 });
  assert.equal(loose.refused, 0, "no price rule left to refuse it");
  assert.equal(loose.held, 0);
});
