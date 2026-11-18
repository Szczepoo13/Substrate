import { test } from "node:test";
import assert from "node:assert/strict";
import { fmtUsd, fmtUsdSigned, fmtUsdSignedNum, reasonsOf } from "../src/lib/format.ts";

test("signed USD: one sign rule for numbers and wei", () => {
  assert.equal(fmtUsdSignedNum(1234.5), "+$1,234.50");
  assert.equal(fmtUsdSignedNum(-12), "−$12.00");
  assert.equal(fmtUsdSignedNum(0), "$0.00");
  assert.equal(fmtUsdSigned("1500000000000000000"), "+$1.50");
  assert.equal(fmtUsdSigned("-262542000000000000000"), "−$262.54");
  assert.equal(fmtUsd(225.554), "$225.55");
});

test("reasonsOf lists reasons with counts, skipping zeros", () => {
  assert.equal(reasonsOf({ WIDTH: 1, RATIO: 2, COOLDOWN: 0 }), "WIDTH, RATIO ×2");
  assert.equal(reasonsOf({}), "");
});
