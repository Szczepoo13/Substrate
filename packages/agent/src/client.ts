import { agentResponseSchema, type AgentInput, type AgentResponse } from "./schema.ts";

/** Client for apps/agent-server: POST {url}/plan. */
export async function requestPlan(url: string, input: AgentInput, init: { timeoutMs?: number } = {}): Promise<AgentResponse> {
  const res = await fetch(`${url.replace(/\/$/, "")}/plan`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(init.timeoutMs ?? 120_000),
  });
  if (!res.ok) throw new Error(`agent-server ${res.status}: ${await res.text()}`);
  return agentResponseSchema.parse(await res.json());
}
