import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { buildPrompt } from "./prompt.ts";
import { replayPlan, type Fixture } from "./replay.ts";
import { sanitize } from "./sanitize.ts";
import { planSchema, type AgentInput, type AgentResponse } from "./schema.ts";

export const DEFAULT_MODEL = "claude-opus-5-5";

/** Shape the model is asked to return (plain types; bounds are enforced afterwards by sanitize + planSchema). */
export const llmPlanSchema = z.object({
  tickLower: z.number(),
  tickUpper: z.number(),
  liquidity: z.string(),
  expectedTick: z.number(),
  maxTickSlippage: z.number(),
  deadline: z.number(),
  rationale: z.string(),
});

/** Minimal surface of the SDK client we use (injectable for tests). */
export interface ParseClient {
  beta: { messages: { parse: (params: never) => Promise<unknown> } };
}

export interface LiveOptions {
  apiKey?: string;
  model?: string;
  /** inject a client (tests); otherwise one is built from apiKey / the environment's credentials */
  client?: ParseClient;
  fixtures?: Fixture[];
}

interface ParsedReply {
  stop_reason?: string | null;
  parsed_output?: z.infer<typeof llmPlanSchema> | null;
}

/**
 * Asks Claude for a plan. Validates with zod; on an invalid reply retries once, then falls back to the
 * deterministic replay plan (mode "replay", rationale says why). API errors also fall back so the demo keeps going.
 */
export async function liveAgentPlan(input: AgentInput, opts: LiveOptions = {}): Promise<AgentResponse> {
  const client = (opts.client ?? new Anthropic(opts.apiKey ? { apiKey: opts.apiKey } : {})) as ParseClient;
  const model = opts.model ?? DEFAULT_MODEL;
  const { system, user } = buildPrompt(input);
  let lastProblem = "";

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const reply = (await client.beta.messages.parse({
        model,
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "low", format: betaZodOutputFormat(llmPlanSchema) },
        system,
        messages: [{ role: "user", content: user }],
      } as never)) as ParsedReply;

      if (reply.stop_reason === "refusal") {
        lastProblem = "model refused";
        continue;
      }
      const out = reply.parsed_output;
      if (!out) {
        lastProblem = "reply did not parse as a plan";
        continue;
      }
      const { rationale, ...raw } = out;
      const checked = planSchema.safeParse(sanitize(raw, input));
      if (!checked.success) {
        lastProblem = `invalid plan: ${checked.error.issues.map((i) => i.message).join("; ")}`;
        continue;
      }
      return { plan: checked.data, rationale, mode: "live" };
    } catch (err) {
      lastProblem = err instanceof Anthropic.APIError ? `API error ${err.status}: ${err.message}` : String(err);
      if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) break;
    }
  }

  const fallback = replayPlan(input, opts.fixtures);
  return { ...fallback, rationale: `[live agent failed (${lastProblem}); replay fallback] ${fallback.rationale}` };
}
