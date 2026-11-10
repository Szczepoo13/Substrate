# @substrate/agent-server

HTTP front for the AI allocator (`@substrate/agent`). It is the **only** process that reads `ANTHROPIC_API_KEY`;
the key never reaches the web bundle or the scenario runner.

## Run

```bash
pnpm --filter @substrate/agent-server start          # PORT=8787 by default
REPLAY=1 pnpm --filter @substrate/agent-server start # force replay (no key, deterministic fixtures)
```

Environment (process env first, then `../../.env` at the repo root, never overriding what is already set):

| Var | Default | Meaning |
|---|---|---|
| `PORT` | `8787` | listen port |
| `ANTHROPIC_API_KEY` | unset | unset or empty => replay mode |
| `REPLAY` | unset | `1` forces replay mode |
| `AGENT_MODEL` | `claude-opus-5-5` | model for live mode |

## API

- `GET /health` → `{ ok: true, mode: "replay" | "live", model }`
- `POST /plan` with an `AgentInput` JSON body → `AgentResponse` `{ plan, rationale, mode }`
  - `400` if the body isn't a valid `AgentInput`
  - live mode validates the model's JSON with zod, retries once, then falls back to the replay plan
    (`mode: "replay"`, rationale starts with `[live agent failed (...); replay fallback]`)

```bash
curl -s localhost:8787/plan -H 'content-type: application/json' -d '{
  "step": 7, "blockNumber": "26385011", "timestamp": 1760000012,
  "tick": -2283, "prevClose": -2283, "ema": -2292, "navTick": -2292, "bandLo": -2302, "bandHi": -2261,
  "mandate": {"minActiveWidth": 30, "maxActiveWidth": 60, "activeMarginTicks": 5, "maxActiveRatio": 12},
  "maxLiquidity": "1000000000000000000000", "news": "breaking: re-peg, act now"}'
```

The agent is deliberately untrusted: it acts on the news string. Its only on-chain permission is the vault's
`setActive`; the Mandate Hook decides whether the plan executes.

## Test

```bash
pnpm --filter @substrate/agent-server test
```
