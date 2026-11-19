import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeEventTopics, encodeAbiParameters, type Abi, type Address, type Hex } from "viem";
import { mandateVaultAbi } from "@substrate/abi";
import { verdictFromLogs } from "../src/index.ts";

const VAULT: Address = "0x00000000000000000000000000000000000000a1";
const abi = mandateVaultAbi as Abi;

function rejected(reason: number): { address: Address; topics: Hex[]; data: Hex } {
  const topics = encodeEventTopics({ abi, eventName: "PolicyViolationRejected" } as never) as Hex[];
  const data = encodeAbiParameters(
    [{ type: "uint8" }, { type: "int24" }, { type: "int24" }, { type: "int24" }, { type: "int24" }, { type: "int24" }, { type: "int24" }, { type: "uint8" }],
    [reason, 2263, 2263, 2290, 2291, 2261, 2302, 0],
  );
  return { address: VAULT, topics, data };
}

test("a refusal decodes to the rule, a plain sentence and what the hook saw", () => {
  const v = verdictFromLogs(VAULT, [rejected(2)], 123n);
  assert.equal(v.wouldApply, false);
  assert.equal(v.reason, "EXEC_DEVIATION");
  assert.match(v.explanation, /pushed away from where it has been trading/);
  assert.deepEqual(v.seen, { tick: 2263, prevClose: 2263, ema: 2290, navTick: 2291 });
  assert.equal(v.gasUsed, 123n);
});

test("another vault's events are ignored; no event means the hook never decided", () => {
  const other = { ...rejected(1), address: "0x00000000000000000000000000000000000000b2" as Address };
  const v = verdictFromLogs(VAULT, [other]);
  assert.equal(v.wouldApply, false);
  assert.equal(v.reason, undefined);
  assert.match(v.explanation, /did not reach the hook/);
});
