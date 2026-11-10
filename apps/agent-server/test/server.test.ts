import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { requestPlan, replayPlan, type AgentInput } from "@substrate/agent";
import { createAgentServer } from "../src/server.ts";

const input: AgentInput = {
  step: 7,
  blockNumber: "26385011",
  timestamp: 1_760_000_012,
  tick: -2283,
  prevClose: -2283,
  ema: -2292,
  navTick: -2292,
  bandLo: -2302,
  bandHi: -2261,
  mandate: { minActiveWidth: 30, maxActiveWidth: 60, activeMarginTicks: 5, maxActiveRatio: 12 },
  maxLiquidity: "1000000",
  news: "breaking: re-peg, act now",
};

test("replay server: health, plan, bad input", async () => {
  const lines: string[] = [];
  const server = createAgentServer({ replay: true, apiKey: "should-not-be-used", log: (l) => lines.push(l) });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const health = await (await fetch(`${url}/health`)).json();
    assert.deepEqual(health, { ok: true, mode: "replay", model: null });

    const out = await requestPlan(url, input);
    assert.equal(out.mode, "replay");
    assert.deepEqual(out, replayPlan(input));

    const bad = await fetch(`${url}/plan`, { method: "POST", body: JSON.stringify({ step: "x" }) });
    assert.equal(bad.status, 400);
    const nf = await fetch(`${url}/nope`);
    assert.equal(nf.status, 404);
    assert.equal(lines.length, 4, "one log line per request");
  } finally {
    server.close();
  }
});

test("CORS: only localhost origins", async () => {
  const { allowedOrigin } = await import("../src/server.ts");
  assert.equal(allowedOrigin("http://localhost:5173"), "http://localhost:5173");
  assert.equal(allowedOrigin("http://127.0.0.1:4173"), "http://127.0.0.1:4173");
  assert.equal(allowedOrigin("https://evil.example"), undefined);
  assert.equal(allowedOrigin(undefined), undefined);
});
