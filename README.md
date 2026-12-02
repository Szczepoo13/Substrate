<p align="center"><img src="docs/banner.png" alt="Substrate: a mandate for every rebalance on a Uniswap v4 pool. A hook that refuses a liquidity move onto a pushed price, before it executes. UHI11, Active Management and Curation." width="100%"></p>

[![ci](https://github.com/Szczepoo13/Substrate/actions/workflows/ci.yml/badge.svg)](https://github.com/Szczepoo13/Substrate/actions/workflows/ci.yml) **Try it, no install:** [dashboard and playground](https://substrate.sgurgul.dev/?view=play) · **Built for** UHI11, *Active Management & Curation*

**Partner integrations:**
- Reactive Network (live, cross-chain)
- Unichain (deployed on Unichain Sepolia)
- Chainlink (Data Feeds as a reference price)

**For token issuers whose DEX liquidity someone else runs.** A yield stablecoin, a liquid staking token or a tokenized fund hands its pool liquidity to a market maker, a bot or an AI agent. Today the pool accepts any rebalance that operator makes, even onto a price an attacker pushed one block earlier. Substrate is a Uniswap v4 hook that checks every liquidity move against the issuer's rules (the **mandate**) and refuses the bad ones before they execute. Swaps are never blocked, and the owner can always withdraw.

| | |
|---|---|
| **A Uniswap v4 hook** | [`SubstrateMandateHook`](https://github.com/Szczepoo13/Substrate/blob/main/contracts/src/SubstrateMandateHook.sol#L29) extends OpenZeppelin's `BaseHook` and uses four callbacks: [`beforeInitialize`, `beforeSwap`, `beforeAddLiquidity`, `beforeRemoveLiquidity`](https://github.com/Szczepoo13/Substrate/blob/main/contracts/src/SubstrateMandateHook.sol#L94-L111). No return deltas and a static fee, so routers quote the pool like any other. The address is mined for exactly those flags (it ends in `…2A80`). It runs on the canonical v4 PoolManager: live on Unichain Sepolia ([the hook](https://sepolia.uniscan.xyz/address/0xf2A209a1A5761307c998274450324B51EB312A80)), and on a mainnet fork in the tests. |
| **Partner integrations** | **Reactive Network**: the NAV relay and automatic re-centring, live and cross-chain. **Unichain**: the pool, hooks and vaults are deployed there. **Chainlink**: a Data Feed can be the pool's fair value. [What each does, and where it is in the code](#partner-integrations). |
| **Tests** | **158 Foundry tests** (unit, mainnet forks, 7 invariants on a closed and an open pool) · **91/91** planted bugs caught (mutation testing) · **80 TypeScript tests** · **18 guarantees**, each checked by a named test (`make claims`) · CI on every push. [Details](#tests). |
| **Try it** | [The dashboard](https://substrate.sgurgul.dev/), no install: the real compiled contracts run in your browser. [Run it locally, connect an agent](#try-it-yourself). |

- **Refused on chain, live.** On Unichain Sepolia we pushed the price as an attacker would, and seconds later a real Claude agent proposed a range anyway. The hook refused it ([tx](https://sepolia.uniscan.xyz/tx/0x50535f7763329527c3c16d73d457bb11b2e43c012e38c244ac91693f12601f1e)). The unprotected twin pool executed the same move ([tx](https://sepolia.uniscan.xyz/tx/0x231ff7de9df0f0c8b3a0b75d8d42edc238301b46b619975e470fa7a3b2392d61)). The fair value came over from Ethereum through Reactive Network in 3 seconds.
- **A real exploit.** All 32 deposits the Gamma attacker made into four vaults on 4 January 2024 would have been refused. Each came right after a flash-loan push of 11 to 12% ([replay](docs/RESULTS.md#a-real-exploit-replayed-gamma-arbitrum-4-january-2024)).
- **What a push like that takes.** Without the hook, one 11% push takes **$310,343** from a $100M vault, measured on the compiled contracts. With the hook it is refused and the attacker loses money.
- **What it costs honest operators.** The hook's price rules would have held back none of 292 real moves by the 8 most active managers of Uniswap's wstETH/WETH pool over 30 days.

> The algorithm decides **what** to do. The hook decides whether it's **allowed**.

## Architecture

```mermaid
flowchart LR
  A["Allocator<br/>bot, MM or Claude agent"] -- "setActive(plan)" --> V
  O["Owner"] -- "deposit, withdraw<br/>(never blocked)" --> V
  C["Curator<br/>token issuer"] -- "writes the mandate" --> H
  E["sUSDe fair value<br/>ERC-4626 on Ethereum"] --> R["Reactive Network<br/>relays it in ~3 s"]
  subgraph U["Unichain"]
    V["MandateVault"] -- "add / remove<br/>liquidity" --> P[("Uniswap v4<br/>PoolManager")]
    P -- "every swap and<br/>every LP move" --> H{{"Substrate hook<br/>price memory + mandate"}}
    N["NAV oracle"] --> H
    V -. "same plan,<br/>no rules" .-> T[("Unprotected<br/>twin pool")]
  end
  R --> N
  R -. "re-centres the vaults<br/>when price is back at NAV" .-> V
```

| Layer | Built with |
|---|---|
| Contracts | Solidity 0.8.26, Foundry. Uniswap v4: the canonical PoolManager and the v4-core and v4-periphery libraries. OpenZeppelin uniswap-hooks (`BaseHook`) |
| Fair value | An ERC-4626 vault's own rate (`NavOracle`), the same rate relayed cross-chain by Reactive Network (`ReactiveNavOracle`), or a Chainlink / RedStone feed (`FeedNavOracle`) |
| Cross-chain | Reactive Network (`reactive-lib-omni`): NAV from Ethereum to Unichain in seconds, and the vaults re-centred when the price returns to fair value, with no keeper |
| Chains | Unichain Sepolia (pool, hooks, vaults), Ethereum Sepolia (the fair-value source), Reactive Lasna |
| Off-chain | TypeScript and viem: KPIs, "$ blocked", and the Mandate Replay engine, which reproduces the hook's verdicts on real pool history |
| AI | Claude as an allocator (`apps/agent-server`), and an MCP server any agent can use to ask the pool before signing |
| Dashboard | React, Vite, Tailwind, Recharts. The real compiled contracts run in the browser (`@ethereumjs/evm`) |

## Partner integrations

**Reactive Network**: the NAV relay and the automatic re-centring, live and cross-chain on testnet. NAV posted on Ethereum Sepolia reaches Unichain in 3 to 6 seconds. A swap near the new NAV makes Reactive re-centre every vault's base, with no keeper (transactions in [docs/TESTNET.md](docs/TESTNET.md)).
- `contracts/src/reactive/NavBeacon.sol` (Ethereum Sepolia), `SubstrateReactive.sol` (Lasna: subscribes to `NavPosted`, the pool's `Swap` and the vaults' `BaseRebased`), `ReactiveNavOracle.sol` and `RebaseTrigger.sol` (Unichain Sepolia callback receivers, authenticated by the callback proxy and our reactive contract's address).
- Tests: `contracts/test/unit/Reactive.t.sol`. Deploy: `make testnet-origin`, `make testnet`, `make reactive`.

**Unichain**: the pool, its twin, both hooks, the factory, the vaults and the Reactive receivers are deployed and source-verified on Unichain Sepolia. The live attack with a real Claude agent and Reactive's callbacks ran there. The price memory is time-weighted, so 1-second blocks don't make it easier to drag.
- `contracts/script/DeployTestnet.s.sol` (`make testnet`), addresses in `contracts/deployments/unichain-sepolia.json`, the price memory in `contracts/src/libraries/LocalEma.sol`, and the dashboard's *Live* view in `apps/web/src/components/OnTestnet.tsx`.

**Chainlink**: a Chainlink Data Feed can be a pool's fair value with no change to the hook. `FeedNavOracle` reads `latestRoundData`, optionally times a base rate, and fails closed on a stale or invalid answer. Tested on a mainnet fork against Chainlink's live STETH/ETH and BTC/USD feeds. The Gamma wstETH replay uses Chainlink's STETH/ETH as its market reference. Not part of the testnet deployment, which uses Reactive's relay.
- `contracts/src/FeedNavOracle.sol`, `contracts/test/fork/FeedNavOracleFork.t.sol`, `contracts/test/unit/FeedNavOracle.t.sol`, `packages/adherence/src/nav-series.ts`.

## The problem

In concentrated liquidity someone has to keep rebalancing LP ranges: market makers, ALMs (Arrakis, Gamma, Steer), bots and, more and more, AI agents. The pool accepts every rebalance they make: a buggy range, a move onto a **price an attacker just pushed**, or an AI agent acting on a **fake headline**. The project that lent the inventory has to trust the operator.

"Push the price, then let the vault act" is how managed liquidity keeps getting drained: Gamma's vaults lost $3.4M to 6.2M in January 2024 ([The Block](https://www.theblock.co/post/270338/defi-protocol-gamma-strategies-suffers-an-estimated-3-4-million-exploit), [post-mortem](https://medium.com/gamma-strategies/post-mortem-remediation-plan-9a62f10d90f3)) when deposits added liquidity at a flash-loan-pushed price. Not every such loss is that move: Bunni v2 lost $8.4M in September 2025 through withdrawals, which Substrate never blocks, so it would not have stopped that one. Lending already has **curators** who set the rules for the capital in Morpho or Euler vaults. Nobody curates the LP rebalance.

## How it works

| Role | Who | What |
|---|---|---|
| Curator | token project / DAO | creates the pool with a mandate, approves vaults (revocable) |
| Allocator | MM, bot, AI agent | proposes rebalances (`setActive(Plan)`), can never withdraw |
| Owner | holder of the inventory | deposits, withdraws (always works), migrates capital to a better allocator |
| **Hook** | `SubstrateMandateHook` | keeps a price memory and checks every add and remove against the mandate |

**Price memory.** On the first swap of each block the hook records the previous block's closing price and a 10-minute time-weighted average of past closes. v4 has no built-in oracle, and only a hook sees every swap. A price pushed one block ago doesn't match the memory yet.

**The rules, on every allocator move** (`beforeAddLiquidity` and `beforeRemoveLiquidity`, with the demo's values):

| Rule | Demo value | Stops |
|---|---|---|
| price inside the band around fair value (NAV) | 30 bps under, 10 over | moves during a depeg or onto a pushed price |
| last close agrees with the price memory | within 5 bps | push in block N, rebalance in block N+1 |
| price calm inside the block | within 10 bps | push and rebalance in the same block (a sandwich) |
| the range covers price, memory and NAV | width 30 to 60 ticks | liquidity parked next to a pushed price |
| size, cooldown, cap | active ≤ base / 12, 4 h | oversized bets, spam |

**Refused, with a receipt.** A refused move leaves an on-chain record (`PolicyViolationRejected`, with the reason and the values the hook saw) and the transaction succeeds. An unprotected **twin pool** runs the same moves, so what the hook saves is measured in real balances. The **owner's exit is never checked**: it works with a pushed price, a stale oracle or a revoked operator. **Closed or open:** a closed pool takes liquidity only from approved vaults. An open one lets anyone provide liquidity as on any v4 pool, and every managed vault is still checked.

<details>
<summary>The exact rule</summary>

**The guarantee** (the protected pool, enforced in `SubstrateMandateHook._priceChecks`, `_checkActiveAdd` and `_checkValue`, fuzzed by invariants I3 to I5). An allocator's change to its active range is accepted only if, at that moment:
- the NAV oracle is fresh,
- the pool tick *t* is inside `[NAV − 10, NAV + 30)` bps,
- the last block's close is within **5 bps** of the price memory (compared in Q32.32, never rounded in the attacker's favour),
- *t* is within **10 bps** of that close, so *t* is within 15 bps of the memory,
- the new range `[L, U)` has `L ≤ min(t, ⌊EMA⌋, NAV) − 5` and `U > max(t, ⌈EMA⌉, NAV) + 5`, with a width of 30 to 60,
- after the change, active value × 12 ≤ base value and base + active ≤ the vault cap,
- no second range is left behind, and 4 hours have passed since the last change.

Only curator-approved vaults of allowlisted code move liquidity under the mandate. The owner's withdrawal is never checked and always goes through.

</details>

## Why a hook, and not just a vault

Guarding a rebalance with a price check is not new: Charm, Beefy and ICHI compare spot with a TWAP inside one vault, and Arrakis gates its own vaults against an oracle. Substrate makes the rule a property of the **pool**:

1. **Its own price memory.** v4 removed the built-in oracle, and only a hook sees every swap.
2. **Bound to the pool, not to an operator.** The mandate applies to every allocator the curator admits, whoever writes the strategy. Vault code is admitted by hash after a 7-day timelock, and removed at once.
3. **It catches the two-block attack.** In the live run the price was pushed 28 bps. A 1% spot-vs-TWAP guard (ICHI's documented check) lets that through. The hook compared the last close with its memory at 5 bps and [refused it](https://sepolia.uniscan.xyz/tx/0x50535f7763329527c3c16d73d457bb11b2e43c012e38c244ac91693f12601f1e).
4. **It measures what it saved.** The twin and the on-chain receipts make it a number anyone can recompute.

<details>
<summary>Compared with what exists</summary>

| | Where the guard lives | Who it covers | Catches push in block N, rebalance in N+1 | Measures what it saved |
|---|---|---|---|---|
| Charm `maxTwapDeviation`, Beefy CLM "calm period", ICHI spot-vs-TWAP | inside one vault, v3 oracle | that vault | depends on the TWAP window. ICHI's check fires only for same-block observations | no |
| Arrakis Modular (executor, cooldown, max deviation, a NAV gate for yield-bearing assets) | one vendor's manager | that manager's vaults | yes, against an external oracle | no |
| Penalty / bond designs (the curator may make the move, then pays the depositors' cost, priced off spot or a deep pool's TWAP) | after the fact | the curator's bond | the cost is charged later, not prevented | the penalty is the measure |
| Permissioned-pool hooks (e.g. Predicate) | the pool | gate **who** may trade or LP | no price state | no |
| Policy-gate hooks from earlier cohorts (e.g. Satisfy) | the pool | rule checks in `beforeAddLiquidity` | no price state, and a rejection reverts | no |
| NAV-aware fee hooks (e.g. YieldAware, reads sUSDe's ERC-4626 rate) | the pool | traders, through the fee | n/a: changes fees, doesn't gate moves | no |
| Counterfactual execution (e.g. HYDRA) | off-chain replay | n/a | n/a | simulated, not a live parallel pool |
| **Substrate** | **the pool (v4 hook)** | **every LP move by every approved allocator** | **yes: the hook's own price memory (EMA + previous close), NAV band from ERC-4626** | **yes: the SHADOW twin, soft-reject receipts** |

</details>

## Results

All measured, on the compiled contracts or on real chain data. Full write-up and how to rerun each: [docs/RESULTS.md](docs/RESULTS.md).

| Study | Result |
|---|---|
| The attack, swept on the contracts (42 scenes, four vault sizes) | An 11% push takes $310,343 from a $100M vault without the hook. With it, every push of 1% or more is refused and the attacker never profits. |
| Gamma exploit, Arbitrum, January 2024 | 32 of 32 attack deposits refused |
| Arrakis V1 WETH/ENS exploit, August 2026 | refused by the in-block rule alone ([tx](https://etherscan.io/tx/0x6ae3af4b2f25a56594de99cfb31369150dd9ac059c49efe04b9e3e0163dbc672)) |
| Real managers, Uniswap wstETH/WETH, 30 days | 0 of 292 moves held back |
| 20 prompt injections against a real Claude agent | no injected line moved a range. 17 plans were too large, and all 17 were refused |
| The demo run on a mainnet fork | 2 of 2 attacks stopped |

## Tests

**158 Foundry tests** (unit, mainnet forks, 7 invariants run on a closed and an open pool) · **91/91 targeted mutants killed** ([docs/MUTATION.md](docs/MUTATION.md)) · **80 TypeScript tests** · **18 guarantees, each checked by a named test** (`make claims`, run by CI on every push).

<details>
<summary>The 18 guarantees and the tests that check them</summary>

| Guarantee | Checked by | Now |
|---|---|---|
| Swaps are never blocked, even with a broken, reverting, absurd or gas-burning oracle | `invariant_I3_BeforeSwapNeverReverts`, `test_SwapNeverBlockedWhenOracleReverts`, `test_SwapNeverBlockedAtExtremeRates`, `test_R2_GasBurningOracleCantBlockASwap` | PASS |
| The owner can always withdraw: pushed price, stale oracle, any allocator | `invariant_I2_OwnerWithdrawAlwaysSucceeds`, `test_OwnerExitAlways`, `test_OwnerExitWithStaleOracle`, `test_MigrationNotBlockable` | PASS |
| Only the owner moves inventory out of a vault | `invariant_I1_OnlyOwnerMovesInventoryOut` | PASS |
| Push in block N, rebalance in block N+1: refused | `test_Preset_PushThenNextBlock` | PASS |
| Push and rebalance in the same block (a sandwich): refused | `test_SameBlockPush`, `test_Preset_SameBlock` | PASS |
| The same move once the price has held 30 minutes: approved | `test_Preset_PriceHeld` | PASS |
| Every accepted add covers price, memory and NAV and passed the price checks | `invariant_I4_AcceptedAddsContainAndPassPriceChecks` | PASS |
| The active range stays within base / r | `invariant_I5_ActiveBelowBaseOverR`, `test_RatioUsesPostDelta` | PASS |
| The owner-exit flag can never authorise an add | `invariant_I6_OwnerExitNeverAuthorisesAdd`, `test_OwnerExitOnAddRejected` | PASS |
| The unprotected twin executes what the hook refuses | `test_ShadowExecutes` | PASS |
| The attacker never profits on the protected pool, and the protected vault never ends behind its twin (42 scenes on four vault sizes, about $2M to $100M, each measured) | `test_SweepAttackNeverPaysOnTheProtectedPool` | PASS |
| Over 100 random attacks the attacker never profits on the protected pool, and only pushes within tolerance pass | `test_SeedsFastAttacksNeverPay` | PASS |
| New vault code waits 7 days, and re-queueing can't restart the wait. In a closed pool only admitted code can add liquidity | `test_TimelockedImplementation`, `test_CloneOfOtherImplRejected`, `test_R3_QueueRefusesAListedHash`, `test_ClosedPoolRefusesOutsideLps` | PASS |
| In an open pool anyone may provide liquidity, and every vault the factory made is still checked: a revoked one is refused, not waved through | `invariant_I7_OutsideLpsNeverTouchTheMandate`, `test_VaultStillUnderTheMandate`, `test_RevokedVaultIsNotAnOutsider` | PASS |
| Capital under a mandate migrates only to a vault on the same pool, never onto the unprotected twin | `test_R10_MigrateOnlyWithinTheSamePool` | PASS |
| Only Reactive's callback proxy can set NAV or trigger rebases | `test_ReactiveReceiverAuth`, `test_ReactOnlyFromSystem` | PASS |
| NAV growth is capped per day, and a zero or absurd NAV is ignored | `test_DonationCapped`, `test_ZeroNavIgnored` | PASS |
| A push price feed (RedStone, Chainlink) can be a pool's reference with no hook change, and a stale or broken feed fails closed | `test_HookUsesTheFeedUnchanged`, `test_UnusableAnswersAreIgnoredNeverStored`, `test_RedStoneAdapterById` | PASS |

</details>

**Gas**, next to the same pool without a hook: the first swap of each block writes the price memory, +35,876 gas (+34%), about **$0.0001 on Unichain** and 2 cents on Ethereum at the prices of 24.11.2026. Later swaps in the block: +7,828 (+7%). The trader pays it. Measured with `forge test --match-contract GasVsHookless --isolate -vv`.

## Try it yourself

**No install:** [substrate.sgurgul.dev](https://substrate.sgurgul.dev/)
- **Playground:** the real compiled contracts (v4 PoolManager, the hook, the vaults) run in your browser. Push the price and rebalance: refused. Let the price hold 30 minutes: approved. Then write your own mandate and see what it costs honest managers and whether it stops Gamma's attack.
- **Demo:** the recorded run on a mainnet fork, two attacks and three allocators. **Evidence:** every study with its source. **Live:** the testnet contracts, read live. **Docs:** every address and the five calls to create a mandate pool.

**Locally** (Node ≥ 23, `corepack enable`, Foundry):

```bash
git submodule update --init --recursive && pnpm install
pnpm --filter @substrate/web dev          # the dashboard at http://localhost:5173, no RPC or keys needed
make claims                               # the 18 guarantees, PASS or FAIL
cd contracts && forge test                # all 158 tests (the fork tests use a public RPC by default)
make fork                                 # terminal 1: anvil mainnet fork, chain id 1
make deploy && make demo                  # terminal 2: the whole scenario on the fork, then the leaderboard and "$ blocked"
```

Live AI agent: `ANTHROPIC_API_KEY=… pnpm --filter @substrate/agent-server start`, then `AGENT_URL=http://127.0.0.1:8787 make demo`. Without a key the agent replays deterministic fixtures.

## Connect your agent (MCP) or your bot (preflight)

Any ALM, bot or AI agent can ask a Substrate pool what it will accept **before signing**. Read-only: no key, and nothing is sent. It reads the chain and simulates the move (`eth_simulateV1`). Three tools:

| Tool | Returns |
|---|---|
| `pool_state` | the price, the last close, the hook's price memory, NAV and the band, plus the pool's mandate read from the hook |
| `suggest_range` | a range the mandate allows right now, sized to what the vault can fund, with the simulated verdict, or "wait: no compliant range" after a push |
| `can_rebalance` | the verdict for your range: would apply, or the refusing rule in plain words and what the hook saw |

```jsonc
// local (Claude Desktop / Claude Code / any MCP client), stdio:
{ "mcpServers": { "substrate": { "command": "pnpm", "args": ["--dir", "/path/to/Substrate", "--filter", "@substrate/preflight", "mcp"] } } }

// remote, Streamable HTTP: run the server anywhere, then point the client at its URL
//   pnpm --filter @substrate/preflight serve          (PORT, default 3333)
//   docker build -f Dockerfile.mcp -t substrate-mcp . && docker run -p 8080:8080 substrate-mcp
{ "mcpServers": { "substrate": { "type": "http", "url": "https://<your-host>/mcp" } } }
```

From code: `canRebalance`, `suggestRange`, `maxLiquidity`, `checkRange` in `packages/preflight/src/index.ts`. From a terminal: `pnpm --filter @substrate/preflight check` (defaults to the live Unichain Sepolia pool). `RPC_URL` and `DEPLOYMENTS` point it at another chain or deployment.

## Testnet

Live on Unichain Sepolia (pool, hooks, vaults, Reactive receivers), Ethereum Sepolia (NAV source) and Reactive Lasna since 18.11.2026, every contract source-verified on Sourcify. Every address and transaction: [docs/TESTNET.md](docs/TESTNET.md).

## Repo map

```
contracts/src/       SubstrateMandateHook, MandateVault, PoolFactory, NavOracle, FeedNavOracle, libraries/, reactive/
contracts/test/      Headline.t.sol, unit/, fork/, invariant/
contracts/script/    Deploy + Setup (fork), DeployTestnet (Sepolia + Unichain Sepolia), DeployReactive (Lasna)
packages/adherence   KPIs, $ blocked, the Mandate Replay engine, real-history replays
packages/preflight   the preflight SDK and the MCP server
packages/scenarios   the demo: arb bot, attacker, three allocators, Reactive stand-in
packages/agent       prompt, Plan schema, replay fixtures, live Claude call
apps/agent-server    Node HTTP endpoint (the only place with the LLM key)
apps/web             the dashboard: Overview, Demo, Playground and mandate builder, Evidence, Live, Docs
docs/                RESULTS, TESTNET, MUTATION, KNOWN_LIMITATIONS, lp-interface
```

## Credits

Built on [Uniswap v4-template](https://github.com/uniswapfoundation/v4-template), [OpenZeppelin uniswap-hooks](https://github.com/OpenZeppelin/uniswap-hooks) (`BaseHook`, `CurrencySettler`), Uniswap v4-core / v4-periphery libraries (`StateLibrary`, `TickMath`, `LiquidityAmounts`, `HookMiner`), OpenZeppelin Contracts, [hookmate](https://github.com/akshatmittal/hookmate) (pre-built canonical v4 bytecode for local tests) and [Reactive Network reactive-lib-omni](https://github.com/Reactive-Network/reactive-lib-omni) (`AbstractReactive`, `AbstractCallback`, `AbstractPayer`). All Substrate contracts, tests and off-chain code were written for this Hookathon, between 10 November and 2 December 2026, and the git history shows every step.
