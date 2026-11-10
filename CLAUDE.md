# Substrate Mandate Hook

Source of truth: docs/SPEC.md (coding spec) and docs/design-v3.8.md (frozen design; wins on conflict).
Deadlines: docs/DEADLINES.md (official submission 03.12 11:59pm PST). Judging rubric: docs/JUDGING.md.

## Commands
- forge build | forge test | forge test --gas-report | forge fmt --check   (run inside contracts/)
- pnpm -r build | make fork | make deploy | make demo | make backtest

## Rules
- Test-first. Never weaken, delete or skip assertions to pass.
- Don't redesign: failing test + docs/KNOWN_LIMITATIONS.md + most conservative fix + tell me.
- Scope is fixed (SPEC §1). Simplify how, never whether.
- One commit per step (Conventional Commits). Report: done / next / risks.
- NEVER add "Co-Authored-By: Claude" or any AI attribution to commits or PR descriptions.
- No secrets in git. LLM key only in apps/agent-server.

## Traps
- anvil fork keeps chain id 1; canonical PoolManager 0x000000000004444c5dc75cB358380D2e3dE08A90; never deploy/compile own PoolManager.
  (Local unit tests on 31337 use hookmate's pre-built canonical PoolManager bytecode, not PoolManager.sol.)
- Hook flags: BEFORE_INITIALIZE|BEFORE_SWAP|BEFORE_ADD_LIQUIDITY|BEFORE_REMOVE_LIQUIDITY, no delta flags; mine salt; not 0x91…; two instances (ENFORCE, SHADOW).
- Hook reverts arrive as WrappedError(target, selector, reason, details).
- currency0 = USDe; pool price = 1/NAV; discount = higher tick.
- before*Liquidity sees pre-op state: use liquidity ± liquidityDelta.
- beforeSwap must never revert.
- OWNER_EXIT only from withdraw/migrateTo; owner exit must work with stale oracle.
- Verify Reactive APIs and addresses in current docs; don't trust memory.
