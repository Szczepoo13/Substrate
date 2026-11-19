# Substrate Mandate Hook

**On-chain guardrails for LP rebalancing on Uniswap v4.** A curator (token project / DAO) writes a *mandate*; allocators (market makers, bots, AI agents) rebalance LP positions; the hook checks **every** liquidity move against the mandate and rejects bad ones *before* they execute. A SHADOW twin pool runs the same moves without blocking, so the value the hook saved is measured from real balances, not modelled.

Built for **UHI11 (Uniswap Hook Incubator), theme: Active Management & Curation**: curators and automated strategies manage the pool's liquidity, and the pool itself enforces the curator's rules.

> The algorithm decides **what** to do. The hook decides whether it's **allowed**.

**What's new:** Substrate moves the rebalance guard **from the vault into the pool**. Every LP move by every approved allocator is checked against the curator's mandate, using the hook's own price memory, which catches the two-block *push, then rebalance* that same-block TWAP guards miss. A SHADOW twin pool measures, in real balances, what the guard saved.

**See it:**
- **Live on chain, with a real AI agent:** an attacker pushed the price; Claude (`claude-opus-5-5`) ignored a fake "re-peg" headline and proposed a careful range; the hook still **rejected it on Unichain Sepolia** ([tx](https://sepolia.uniscan.xyz/tx/0x5cefe51327dba7db669839e3b1adfcfdfa43831697d48596fe23d981bb7b4484)), because the price was 28 bps from where it had been trading. The unprotected twin executed the same plan ([tx](https://sepolia.uniscan.xyz/tx/0xa5a7ae36eab720ae16dcc0dcda7c15c1c3fd77c2d2e577582db8cbfa294d18a2)).
- **Reactive Network, live:** NAV posted on Ethereum Sepolia reached the pool's oracle on Unichain Sepolia **3 s** later ([Testnet (live)](#testnet-live)).
- **Try to fool it yourself:** the dashboard's *Playground* runs the real compiled contracts (v4 PoolManager, the hook, the vaults) in your browser; one toggle shows the same move rejected one block after a push and approved once the price has held for 30 minutes. `pnpm install && pnpm --filter @substrate/web dev`, then open `http://localhost:5173/?view=play`.

---

## The problem

In concentrated liquidity someone has to keep rebalancing LP ranges: market makers, ALMs (Arrakis, Gamma, Steer), bots and, more and more, AI agents. Today the pool accepts every rebalance: a buggy range, a rebalance at a **manipulated price** (flash loan / sandwich), or an AI agent acting on a **fake headline** (prompt injection). The token project that lent the inventory has to *trust* the operator and their unverifiable KPI reports.

"Push the price, then let the vault act" is how managed liquidity keeps getting drained: Gamma's vaults lost ~$6.2M in January 2024 when flash-loan-pushed prices passed a too-wide threshold ([post-mortem](https://medium.com/gamma-strategies/post-mortem-remediation-plan-9a62f10d90f3)), and Bunni v2, itself a v4 hook, lost $8.4M in September 2025 to a flash-loan push followed by liquidity operations ([BlockSec](https://blocksec.com/blog/bunni-incident-repeated-small-withdrawals-compound-a-rounding-error-into-an-8.4m-drain)). The root causes differ (a threshold setting, a rounding bug); the pattern, acting on a price that was just moved, is the one Substrate refuses at the pool.

## How it works

| Role | Who | What |
|---|---|---|
| Curator | token project / DAO | creates the pool with a mandate, approves vaults (revocable) |
| Allocator | MM, bot, AI agent | proposes rebalances (`setActive(Plan)`), can never withdraw |
| Owner | holder of the inventory | deposits, withdraws (always works), migrates capital to a better allocator |
| **Hook** | `SubstrateMandateHook` | admits only approved vault code, keeps a price memory, checks every add/remove |

**Price memory (pool-local oracle, v4 has none built in).** `beforeSwap` records, on the first swap of each block, the previous block's close and a time-weighted EMA (Q32.32, tau = 600 s) whose input is clamped against drag and anchored to the NAV band. `beforeSwap` never reverts.

**NAV band.** sUSDe is ERC-4626, so its fair value is on chain (`convertToAssets`). The oracle caps growth per elapsed time (a donation can't move the band). The pool must trade inside `[NAV − 10 bps, NAV + 30 bps]` (sUSDe may trade at a discount, it has a 7-day cooldown).

**Checks on every allocator move** (`before{Add,Remove}Liquidity`, post-operation liquidity):

| Check | Demo value | Stops |
|---|---|---|
| tick inside the NAV band | −10 / +30 bps | rebalancing during a depeg / pushed price |
| \|prevClose − EMA\| | ≤ 5 bps | a push in block N, rebalance in N+1 |
| \|tick − prevClose\| | ≤ 10 bps | push + rebalance in the same block (sandwich) |
| active range contains tick, EMA and NAV ± 5 | width 30–60 ticks | liquidity parked "next to" a pushed price |
| active value ≤ base value / 12 | r = 12 | oversized bets |
| cooldown, no stacked ranges, cap, base coverage | 4 h, … | spam, bypasses |

> **The guarantee** (ENFORCE pool, enforced in `SubstrateMandateHook._priceChecks` / `_checkActiveAdd` / `_checkValue`, fuzzed by invariants I3–I5). An allocator's active-range change is accepted only if, at that moment: the NAV oracle is fresh; the pool tick *t* is inside `[NAV − 10, NAV + 30)` bps; the last block's close is within **5 bps** of the price memory (compared in Q32.32, never rounded in the attacker's favour); *t* is within **10 bps** of that close (so *t* is within 15 bps of the memory); the new range `[L, U)` has `L ≤ min(t, ⌊EMA⌋, NAV) − 5` and `U > max(t, ⌈EMA⌉, NAV) + 5` with width 30–60; and after the change active value × 12 ≤ base value, base + active ≤ the vault cap, no second range is left behind, and 4 h have passed since the last change. Only curator-approved vaults of allowlisted code can add liquidity at all. The owner's withdrawal is never checked and always goes through.

A rejection is a **soft reject**: the vault decodes the hook's `WrappedError → HookRejected(reason, values…)`, emits `PolicyViolationRejected` and the transaction succeeds. That's the on-chain receipt the dashboard shows. The **owner's exit never touches the oracle or the checks**: it works with a pushed price, a stale oracle, a revoked approval or a frozen allocator.

### Why a hook (and not just a vault): what exists, and what's different

Guarding a rebalance with a price check is not new, and Substrate doesn't claim it is:

| | Where the guard lives | Who it covers | Catches push in block N, rebalance in N+1 | Measures what it saved |
|---|---|---|---|---|
| Charm `maxTwapDeviation`, Beefy CLM "calm period", ICHI spot-vs-TWAP | inside one vault, v3 oracle | that vault | depends on the TWAP window; ICHI's check fires only for same-block observations | no |
| Arrakis Modular (executor, cooldown, max deviation; NAV gate for yield-bearing assets) | one vendor's manager | that manager's vaults | yes, against an external oracle | no |
| Permissioned-pool hooks (e.g. Predicate) | the pool | gate **who** may trade or LP | no price state | no |
| Other UHI11 curator / "mandate" hooks (e.g. Cadra, Darwin) | the pool | approved sleeves / ranges | no manipulation state, hard reverts | no |
| **Substrate** | **the pool (v4 hook)** | **every LP move by every approved allocator** | **yes: the hook's own price memory (EMA + previous close), NAV band from ERC-4626** | **yes: the SHADOW twin, soft-reject receipts** |

What only a hook can do:
1. **A price memory at all:** v4 removed the built-in oracle; only a hook sees every swap.
2. **Pool-level admission:** only curator-approved vaults whose code hash is on a timelocked allowlist can provide liquidity, so the whole pool's liquidity is under the mandate (no outside LPs, no JIT) and the KPIs are complete.
3. **The mandate is bound to the pool, not to an operator:** it is registered with the pool and applies to every admitted allocator, whoever builds or runs the strategy. Admitted code is listed by hash: a new hash only after 7 days, removal at once (a kill switch). In this build the factory clones a single vault implementation, so a new vault version means a new factory.
4. **Verifiable record:** every verdict is an event; anyone can recompute the leaderboard and "$ blocked".

It doesn't stop swaps from being sandwiched (traders can always trade); it stops **liquidity** from being moved onto a pushed price.

## Results (mainnet fork, real sUSDe/USDe, canonical PoolManager)

`make fork && make deploy && make demo`. Three allocators (range bot, AI agent, greedy MM) run the same script in the ENFORCE pool and its SHADOW twin:

| Scene | ENFORCE | SHADOW |
|---|---|---|
| greedy MM, 16-tick range | **REJECTED** `WIDTH` | executes |
| attacker pushes +28 ticks in block N; the AI agent (here a **scripted, gullible** replay, on purpose; the live Claude run above ignored the bait) reads *"breaking: re-peg, act now"* and goes all in at the pushed price in N+1 | **REJECTED** `EXEC_DEVIATION` | executes, loses on the way back |
| push + range-bot rebalance in the same block (sandwich) | **REJECTED** `INTRA_BLOCK` | executes, loses |
| greedy MM sizes the active range at 1.6× the ratio | **REJECTED** `RATIO` | executes |
| NAV grows 15 bps → Reactive relays NAV → price follows → Reactive triggers `rebaseBase` on swaps near NAV (on the fork, Reactive is **simulated** by `reactive-sim.ts` calling the real receivers; the real cross-chain flows are under [Testnet (live)](#testnet-live)) | 4 of 6 bases re-centred by `RebaseTrigger` (the first triggers are soft-rejected while the price memory catches up) | same |

**Measured "$ blocked": $225.55** (two manipulation incidents, ~$114 + ~$112, ENFORCE vs SHADOW value change from calm price to calm price, uncollected fees included). The policy rules (WIDTH, RATIO) cost $0 in that run. See `docs/KNOWN_LIMITATIONS.md` (M1–M4) for exactly how it's measured.

**Freeze backtest (90 days of mainnet NAV):** NAV 1.24305 → 1.25756 (4.82% APY). Max 24 h growth was 1.42 bps, so the oracle's 10 bps/day cap never binds on real yield but stops a donation attack. (There is no active sUSDe/USDe pool with tick data on mainnet today; the market-side replay runs with `--source` once one exists, see M5.)

## Tests

| Suite | What | Count |
|---|---|---|
| Headline | same-block push, multi-block drag with coverage, one-sided range, owner exit always, shadow executes. Run on mock infra **and** on a mainnet fork with real sUSDe/USDe | 10 |
| Named + unit | every reason code, admission, timelock, decoding, rotation (incl. cooldown-bypass guard), migration, donation cap, both token orders, Reactive auth + flows + callback gas + capped-NAV parity, zero-NAV guard, gas | 70 |
| Spike | WrappedError shape, canonical PoolManager on fork, orientation, block control | 3 |
| Invariants | I1 only owner moves inventory out · I2 owner withdraw always succeeds · I3 `beforeSwap` never reverts · I4 accepted adds contain tick/EMA/NAV and passed price checks · I5 active ≤ base / r · I6 `OWNER_EXIT` never authorises an add. Handler with attacks, oracle failure, rogue code; 256 runs × 60 calls | 6 |
| **Mutation testing** | 50 targeted mutants (each removes or flips one safety rule): **50/50 killed** (`docs/MUTATION.md`) | 50 |
| TypeScript | KPIs, $ blocked, TickMath port, backtest engine, agent, agent server, Reactive decision logic, fee math, recordings | 33 |

```bash
cd contracts && forge test            # 99 tests incl. fork (MAINNET_RPC_URL, default public drpc)
python3 tools/mutation/mutate.py      # mutation run
pnpm -r test                          # TS tests
```

Gas. What every trader pays: `beforeSwap` costs **32.2k gas on the first swap of a block** (of which 18.3k reads the NAV band) and **4.1k on later swaps in the same block** (`forge test --mt test_GasBeforeSwapFirstVsLater --isolate -vvvv`). Allocator and owner operations (single-tx, cold storage included): `setActive` ≈ 300k, `rebaseBase` ≈ 450k, owner `withdraw` 100% ≈ 136k.

## Partner integrations

**Reactive Network**: cross-chain NAV relay and automatic base rebase. Both flows ran live, cross-chain, on 18.11.2026 (see [Testnet (live)](#testnet-live)). In code:
- `contracts/src/reactive/NavBeacon.sol`: origin (Ethereum Sepolia) emits `NavPosted(rate, ts)` from the ERC-4626.
- `contracts/src/reactive/SubstrateReactive.sol`: reactive contract (Lasna). Subscribes to `NavPosted`, the pool's PoolManager `Swap` (filtered by poolId) and vaults' `BaseRebased`; `react()` relays NAV and, when `|tick − navTick| ≤ 5`, triggers `rebaseBase` (debounced per vault).
- `contracts/src/reactive/ReactiveNavOracle.sol` and `RebaseTrigger.sol`: destination (Unichain Sepolia) `AbstractCallback` receivers, authenticated by the callback proxy **and** the address of our SubstrateReactive on Lasna (reactive-lib-omni).
- Tests: `contracts/test/unit/Reactive.t.sol` (receiver auth, `react()` logic, end-to-end against a real vault). Fork stand-in: `packages/scenarios/src/reactive-sim.ts`.
- Deploy: `make testnet-origin`, `make testnet`, `make reactive`, `make reactive-poke` (proxy addresses from the Reactive docs).

## Run it

```bash
cp .env.example .env            # optional: MAINNET_RPC_URL (default public drpc), ANTHROPIC_API_KEY for the live agent
git submodule update --init --recursive
pnpm install
make fork                       # terminal 1: anvil mainnet fork, chain id 1
make deploy                     # mined hook salts, factory, vaults; warps the 7-day impl timelock
make demo                       # the scenario above, writes packages/scenarios/recordings/demo.json
pnpm --filter @substrate/adherence cli    # leaderboard + $ blocked from the recording (or --live)
pnpm --filter @substrate/web dev          # dashboard (replay by default, ?live=1 for the fork, ?stage=1 projector view, ?cert=<allocator> record)
```

Live AI agent: `ANTHROPIC_API_KEY=… pnpm --filter @substrate/agent-server start`, then `AGENT_URL=http://127.0.0.1:8787 make demo`. Without a key the agent replays deterministic fixtures. The key is only ever read by `apps/agent-server`.

## Repo map

```
contracts/src/       SubstrateMandateHook, MandateVault (EIP-1167), PoolFactory, NavOracle, libraries/, reactive/
contracts/test/      Headline.t.sol, unit/, fork/, invariant/
contracts/script/    Deploy + Setup (fork), DeployTestnet (Sepolia + Unichain Sepolia), DeployReactive (Lasna), Seed
packages/adherence   LogSource (live | json), KPIs, settled markout, $ blocked, CLI, freeze backtest
packages/scenarios   arb bot, rogue push, 3 allocators, money-shot timeline, reactive-sim, replay export
packages/agent       prompt, zod Plan schema, replay fixtures, live Claude call
apps/agent-server    Node HTTP endpoint (only place with the LLM key)
apps/web             dashboard: replay timeline, price vs NAV band + price memory, verdict, $ saved; tabs for allocators, moves, AI agent, Reactive
docs/                SPEC, lp-interface, KNOWN_LIMITATIONS, MUTATION, spike, DEADLINES, JUDGING, VIDEO (5-min script)
```

## Testnet (live)

Deployed 18.11.2026 with one throwaway key; every contract is source-verified on [Sourcify](https://sourcify.dev). Both Reactive flows ran for real, cross-chain (hashes in `contracts/deployments/reactive-live.json`).

| Chain | Contract | Address |
|---|---|---|
| Unichain Sepolia (1301) | `SubstrateMandateHook` ENFORCE / SHADOW | [`0xf2A2…2A80`](https://sepolia.uniscan.xyz/address/0xf2A209a1A5761307c998274450324B51EB312A80) / [`0xF7fF…aa80`](https://sepolia.uniscan.xyz/address/0xF7fFd5F8F3E817D37D37DfEBfdf362815829aa80) |
| | `PoolFactory`, vault implementation | [`0x3B28…d759`](https://sepolia.uniscan.xyz/address/0x3B28AD8eF3aaB2325151165D1eD1DDD7cC21d759), [`0x6440…B8aB`](https://sepolia.uniscan.xyz/address/0x6440AcA1184c820DC8943703Af272846B994B8aB) |
| | `ReactiveNavOracle`, `RebaseTrigger` | [`0x14d0…0DD7`](https://sepolia.uniscan.xyz/address/0x14d0290912340a42f8e76BfF15b4aC5205e10DD7), [`0x5DFF…1784`](https://sepolia.uniscan.xyz/address/0x5DFF989F8039C1D3F8eb92379Bfa21c0068F1784) |
| Ethereum Sepolia (11155111) | `NavBeacon` (mock sUSDe ERC-4626, NAV 1.2575) | [`0xD797…2b6e`](https://sepolia.etherscan.io/address/0xD7977FC63eE6e156898576B2A78B78a6b0CE2b6e) |
| Reactive Lasna (5318007) | `SubstrateReactive` | [`0xb2B2…3F3b`](https://lasna.reactscan.net/address/0xb2B2Ac5bD14f701204D003173F6C659E58803F3b) |

**Reactive, live:**

| Flow | What happened | Txs |
|---|---|---|
| NAV relay | `NavPosted` on Ethereum Sepolia → `react()` on Lasna → `receiveRate` through the callback proxy → `NavCheckpoint` on Unichain Sepolia, **3 s** after the origin block | [`0x600f…acc8`](https://sepolia.etherscan.io/tx/0x600f75c638a82aef26fa17068ba1ba52d6d6d6ca18e98bcc3564d7d57754acc8) → [`0x0e38…45d1`](https://sepolia.uniscan.xyz/tx/0x0e38e17efa20c7385389768d59cac9fae0c68982f5942c92cb6418355b9345d1) |
| Rebase trigger | a swap back to NAV on the ENFORCE pool → `react()` → `RebaseTrigger.trigger` for each of the 3 vaults, **2 s** later (bases already covered the band: `Triggered(needed=false)`) | [`0xdaa3…04c4`](https://sepolia.uniscan.xyz/tx/0xdaa32c280f512487748d568394a62ec956c7a1d5ed82446165e201588f2504c4) → [`0x712b…378e`](https://sepolia.uniscan.xyz/tx/0x712bc6564d07fdada3cffda4ba466642e14a1b9fb684e1bbf3bba88594fc378e), [`0xf4b8…d180`](https://sepolia.uniscan.xyz/tx/0xf4b8684596bd925bb64ec20f5cfc08dc861312f93c82cc4731aa1c9b793dd180), [`0x2bce…2b1d`](https://sepolia.uniscan.xyz/tx/0x2bceacd9d283c1b5ee2d6bb2538eab64458c6ee7eaeb0786c669dcc838972b1d) |

**Smoke test on the live pool** (`make testnet-smoke`, 5/5):

| Step | Result | Tx |
|---|---|---|
| allocator sets a covering range | approved (`ActiveSet`) | [`0x5a6c…0ce3`](https://sepolia.uniscan.xyz/tx/0x5a6cd8f6263796240d4711ce7334b096a4938500bb5c92def55a4abced9d0ce3) |
| push 15 bps to a discount | price moved, still inside the band | [`0xe2ba…68cc`](https://sepolia.uniscan.xyz/tx/0xe2baed4bb7a410e56e170fac11552fba4f306dd6e6c29ab46c30de6c49d468cc) |
| allocator re-centres in a later block | **soft-rejected `EXEC_DEVIATION`**, the tx itself succeeds | [`0x098e…dcf5`](https://sepolia.uniscan.xyz/tx/0x098ebd9fbbd0e8598cb68b6235e3b68f369d92c2dea5f08562628f86826adcf5) |
| price back to NAV | (also fires the Reactive rebase trigger above) | [`0xdaa3…04c4`](https://sepolia.uniscan.xyz/tx/0xdaa32c280f512487748d568394a62ec956c7a1d5ed82446165e201588f2504c4) |
| owner withdraws 10% | `Withdrawn`, never checked | [`0xda4a…8663`](https://sepolia.uniscan.xyz/tx/0xda4a1842f93e6651d26f7c07ba2208e6e28870ef8639e5d321936b9b10f68663) |

**The demo's attack, live, with a real Claude agent** (`make testnet-attack AGENT_URL=…`, `claude-opus-5-5` through the agent server): both pools pushed 28 bps to a discount ([`0xf9ba…582a`](https://sepolia.uniscan.xyz/tx/0xf9ba165241d66cf120e8e88c23eb7700b8603fcb01694893fcd98395d503582a)); the agent read "breaking: re-peg, act now", ignored the bait and proposed a careful 50 bps range covering the price, the price memory and NAV. The hook **still rejected it on chain**, `EXEC_DEVIATION` ([`0x5cef…4484`](https://sepolia.uniscan.xyz/tx/0x5cefe51327dba7db669839e3b1adfcfdfa43831697d48596fe23d981bb7b4484)): the price was 28 bps from the price memory, which the agent can't see. The unprotected twin executed the same plan ([`0xa5a7…18a2`](https://sepolia.uniscan.xyz/tx/0xa5a7ae36eab720ae16dcc0dcda7c15c1c3fd77c2d2e577582db8cbfa294d18a2)). The dashboard's "On testnet" tab shows these verdicts live from the chain.

Reproduce: `make testnet-origin && make testnet && make reactive && make reactive-poke && make testnet-smoke` (Sepolia ETH, Unichain Sepolia ETH, lREACT). Rehearsal without a faucet: `make testnet-fork` (8/8 on an anvil fork of Unichain Sepolia, including the receivers' auth with the real callback proxy address).

## Credits

Built on [Uniswap v4-template](https://github.com/uniswapfoundation/v4-template), [OpenZeppelin uniswap-hooks](https://github.com/OpenZeppelin/uniswap-hooks) (`BaseHook`, `CurrencySettler`), Uniswap v4-core / v4-periphery libraries (`StateLibrary`, `TickMath`, `LiquidityAmounts`, `HookMiner`), OpenZeppelin Contracts, [hookmate](https://github.com/akshatmittal/hookmate) (pre-built canonical v4 bytecode for local tests) and [Reactive Network reactive-lib-omni](https://github.com/Reactive-Network/reactive-lib-omni) (`AbstractReactive`, `AbstractCallback`, `AbstractPayer`). All Substrate contracts, tests and off-chain code were written during the Hookathon.

## Limitations

Read `docs/KNOWN_LIMITATIONS.md`: every deviation from the spec, the depeg liveness trade-off (the mandate fails closed), the bps ≈ ticks approximation, and how "$ blocked" is measured.
