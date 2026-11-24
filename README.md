# Substrate: a mandate for every rebalance on a Uniswap v4 pool

[![ci](https://github.com/Szczepoo13/Substrate/actions/workflows/ci.yml/badge.svg)](https://github.com/Szczepoo13/Substrate/actions/workflows/ci.yml) **Try it, no install:** [dashboard and playground](https://szczepoo13.github.io/Substrate/?view=play) · **Built for** UHI11, *Active Management & Curation* · **Partner:** Reactive Network (live)

Token projects hand their liquidity to market makers, bots and now AI agents. Today the pool accepts any rebalance they make, even onto a price an attacker pushed one block earlier.
Substrate is a Uniswap v4 hook that checks every liquidity move against the project's rules (the **mandate**) and refuses the bad ones **before they execute** (penalty designs charge the curator afterwards; here the bad move never happens). Swaps are never blocked, and the owner can always withdraw.
The hook remembers where the price has been trading, so *push in block N, rebalance in block N+1* is refused: the two-block pattern that same-block TWAP checks miss.
An unprotected **twin** pool runs exactly the same moves, so what the hook saves is measured in real balances, not modelled.
**Live on Unichain Sepolia:** an attacker pushed the price, a real Claude agent proposed a careful range anyway, and the hook **rejected it on chain** ([tx](https://sepolia.uniscan.xyz/tx/0x50535f7763329527c3c16d73d457bb11b2e43c012e38c244ac91693f12601f1e)) while the twin executed it ([tx](https://sepolia.uniscan.xyz/tx/0x231ff7de9df0f0c8b3a0b75d8d42edc238301b46b619975e470fa7a3b2392d61)). Reactive Network brought the fair value (NAV) over from Ethereum in **3 seconds**.
**On a real exploit:** replayed through the same rules, the 32 deposits the Gamma attacker made into four Gamma vaults on Arbitrum (4 January 2024), each at a price flash-pushed 11–12% off fair value, would **all have been refused** ([how, and what it costs honest moves](#results-mainnet-fork-real-susdeusde-canonical-poolmanager); `make incidents`).

> The algorithm decides **what** to do. The hook decides whether it's **allowed**.

```mermaid
flowchart LR
  C[Curator<br/>token project / DAO] -->|mandate, approves vaults| H
  A[Allocator<br/>MM / bot / AI agent] -->|proposes a range| V[Vault]
  O[Owner] -->|deposit, withdraw: never blocked| V
  V -->|add / remove liquidity| P[(v4 pool<br/>sUSDe / USDe)]
  P --> H{{Substrate hook<br/>price memory + mandate}}
  H -->|refused: on-chain receipt| V
  V -.->|same plan, no rules| T[(Unprotected twin)]
  E[sUSDe fair value<br/>on Ethereum] --> R[Reactive Network] --> N[NAV oracle] --> H
  R -->|price back at NAV: re-centre| V
```

<details>
<summary><b>Six terms used below</b></summary>

| Term | Meaning |
|---|---|
| **NAV** | sUSDe's fair value in USDe, read on chain from the ERC-4626 vault (`convertToAssets`). |
| **bps / tick** | 1 bp = 0.01%; on this pool one tick is about one bp. |
| **NAV band** | where the pool's price may be when liquidity moves: from 10 bps above NAV to 30 bps below it. |
| **Price memory** | the hook's own record of the last block's closing price and a 10-minute average of past closes. |
| **Protected pool / twin** | the pool the hook guards (ENFORCE mode) and its unprotected copy (SHADOW mode) that executes every move. |
| **Base / active range** | each vault's wide safety position around the band, and the narrower range the allocator steers (capped at 1/12 of the base). |

</details>

**See it yourself** (the dashboard has six views: *Overview* says what it is, then *Demo*, *Playground*, *Evidence*, *Live*, *Docs*):
- **Playground:** the real compiled contracts (v4 PoolManager, the hook, the vaults) run in your browser. Push the price, rebalance next block: rejected. Let the price hold 30 minutes: approved. It refuses moves onto a price that hasn't held, not rebalancing as such.
- **Demo:** the recorded run on a mainnet fork with real sUSDe/USDe, two attacks and three allocators, every number recomputed from the logs.
- **Preflight and MCP for agents and ALMs:** ask the pool before you sign; an MCP server (local or by URL) gives any AI agent `pool_state`, `suggest_range` and `can_rebalance`. In the live attack the agent's preflight said "would be refused: EXEC_DEVIATION" and the chain agreed. [Connect your agent](#connect-your-agent-mcp-or-your-bot-preflight).
- **Evidence:** every study in one table (the Gamma replay, Arrakis on syrupUSDC, 30 days of real managers, 200 random scenes, the sweep, 20 prompt injections), each with its source.
- **Live:** reads from Unichain Sepolia: the NAV Reactive relayed, the recorded Claude attack, the six-step Reactive loop with its transactions, the latest verdicts.
- **Docs:** every address with copy and Sourcify links, the five calls to create a mandate pool, the mandate's fields, the reference-price options, agent setup.
- Locally (Node ≥ 23, `corepack enable`): `pnpm install && pnpm --filter @substrate/web dev`, then <http://localhost:5173>. No RPC, keys or Foundry needed for the dashboard.

**What it guarantees, and the test that checks each one.** `make claims` reruns them and prints this table (CI runs it on every push):

| Guarantee | Checked by | Now |
|---|---|---|
| Swaps are never blocked, even with a broken, reverting or absurd oracle | `invariant_I3_BeforeSwapNeverReverts`, `test_SwapNeverBlockedWhenOracleReverts`, `test_SwapNeverBlockedAtExtremeRates` | PASS |
| The owner can always withdraw: pushed price, stale oracle, any allocator | `invariant_I2_OwnerWithdrawAlwaysSucceeds`, `test_OwnerExitAlways`, `test_OwnerExitWithStaleOracle`, `test_MigrationNotBlockable` | PASS |
| Only the owner moves inventory out of a vault | `invariant_I1_OnlyOwnerMovesInventoryOut` | PASS |
| Push in block N, rebalance in block N+1: refused | `test_Preset_PushThenNextBlock` | PASS |
| Push and rebalance in the same block (a sandwich): refused | `test_SameBlockPush`, `test_Preset_SameBlock` | PASS |
| The same move once the price has held 30 minutes: approved | `test_Preset_PriceHeld` | PASS |
| Every accepted add covers price, memory and NAV and passed the price checks | `invariant_I4_AcceptedAddsContainAndPassPriceChecks` | PASS |
| The active range stays within base / r | `invariant_I5_ActiveBelowBaseOverR`, `test_RatioUsesPostDelta` | PASS |
| The owner-exit flag can never authorise an add | `invariant_I6_OwnerExitNeverAuthorisesAdd`, `test_OwnerExitOnAddRejected` | PASS |
| The unprotected twin executes what the hook refuses | `test_ShadowExecutes` | PASS |
| The attacker never profits on the protected pool, and the protected vault never ends behind its twin (24-scene sweep) | `test_SweepAttackNeverPaysOnTheProtectedPool` | PASS |
| Over 100 random attacks the attacker never profits on the protected pool; only pushes within tolerance pass | `test_SeedsFastAttacksNeverPay` | PASS |
| New vault code waits 7 days; only admitted code can add liquidity | `test_TimelockedImplementation`, `test_CloneOfOtherImplRejected` | PASS |
| Only Reactive's callback proxy can set NAV or trigger rebases | `test_ReactiveReceiverAuth`, `test_ReactOnlyFromSystem` | PASS |
| NAV growth is capped per day; a zero or absurd NAV is ignored | `test_DonationCapped`, `test_ZeroNavIgnored` | PASS |
| A push price feed (RedStone, Chainlink) can be a pool's reference with no hook change; a stale or broken feed fails closed | `test_HookUsesTheFeedUnchanged`, `test_UnusableAnswersAreIgnoredNeverStored`, `test_RedStoneAdapterById` | PASS |

---

## The problem

In concentrated liquidity someone has to keep rebalancing LP ranges: market makers, ALMs (Arrakis, Gamma, Steer), bots and, more and more, AI agents. Today the pool accepts every rebalance: a buggy range, a rebalance at a **manipulated price** (flash loan / sandwich), or an AI agent acting on a **fake headline** (prompt injection). The token project that lent the inventory has to *trust* the operator and their unverifiable KPI reports.

"Push the price, then let the vault act" is how managed liquidity keeps getting drained: Gamma's vaults lost $3.4M–6.2M in January 2024 (estimates differ: [The Block](https://www.theblock.co/post/270338/defi-protocol-gamma-strategies-suffers-an-estimated-3-4-million-exploit), [post-mortem](https://medium.com/gamma-strategies/post-mortem-remediation-plan-9a62f10d90f3)) when flash-loan-pushed prices passed a too-wide threshold: the deposits added liquidity at the pushed price, the move Substrate refuses at the pool. Not every push-then-act loss is that one: Bunni v2, itself a v4 hook, lost $8.4M in September 2025 to a flash-loan push followed by repeated small withdrawals that compounded a rounding error ([BlockSec](https://blocksec.com/blog/bunni-incident-repeated-small-withdrawals-compound-a-rounding-error-into-an-8.4m-drain)). Withdrawals are exits, which Substrate never blocks, so it would not have stopped that one.

Why now: lending already has **curators**, risk managers who set the rules for the capital allocated in Morpho or Euler vaults (billions of dollars under curation; [DefiLlama](https://defillama.com/)), but nobody curates the LP rebalance. And AI agents got liquidity-management tools from Uniswap Labs in 2026 ([Uniswap](https://blog.uniswap.org/)), yet capital doesn't trust them: agent-run vaults have seen deposits come and go within weeks. A mandate the pool enforces lets a project hand liquidity to an operator, human or agent, without having to trust it.

## How it works

| Role | Who | What |
|---|---|---|
| Curator | token project / DAO | creates the pool with a mandate, approves vaults (revocable) |
| Allocator | MM, bot, AI agent | proposes rebalances (`setActive(Plan)`), can never withdraw |
| Owner | holder of the inventory | deposits, withdraws (always works), migrates capital to a better allocator |
| **Hook** | `SubstrateMandateHook` | admits only approved vault code, keeps a price memory, checks every add/remove |

**Price memory (v4 has no built-in oracle; only a hook sees every swap).** On the first swap of each block the hook writes down the previous block's closing price and updates a 10-minute average of past closes. A rebalance is allowed only when the last close agrees with that average, so a price pushed one block ago doesn't count yet. The average is time-weighted, so Unichain's 1-second blocks don't make it easier to drag. Recording it never blocks a swap.

<details><summary>Details</summary>

A time-weighted EMA in Q32.32 (τ = 600 s), its input clamped against slow drag and anchored to the NAV band; compared to the last close in Q32.32, so a fractional value is never rounded in the attacker's favour. `beforeSwap` never reverts (invariant I3).
</details>

**NAV band.** sUSDe is a yield-bearing token (ERC-4626), so its fair value is on chain (`convertToAssets`): exactly the kind of asset whose secondary-market liquidity a project wants managed, and that Unichain's track calls for. The oracle caps growth per elapsed time (a donation can't move the band). The pool must trade inside `[NAV − 10 bps, NAV + 30 bps]` (sUSDe may trade at a discount, it has a 7-day cooldown).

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
| Penalty / bond designs (the curator may make the move, then pays the depositors' cost, priced off spot or a deep pool's TWAP) | after the fact | the curator's bond | the cost is charged later, not prevented | the penalty is the measure |
| Permissioned-pool hooks (e.g. Predicate) | the pool | gate **who** may trade or LP | no price state | no |
| Policy-gate hooks from earlier cohorts (e.g. Satisfy) | the pool | rule checks in `beforeAddLiquidity` | no price state; rejections revert | no |
| NAV-aware fee hooks (e.g. YieldAware, reads sUSDe's ERC-4626 rate) | the pool | traders, through the fee | n/a: changes fees, doesn't gate moves | no |
| Counterfactual execution (e.g. HYDRA) | off-chain replay | — | — | simulated, not a live parallel pool |
| **Substrate** | **the pool (v4 hook)** | **every LP move by every approved allocator** | **yes: the hook's own price memory (EMA + previous close), NAV band from ERC-4626** | **yes: the SHADOW twin, soft-reject receipts** |

What only a hook can do:
1. **A price memory at all:** v4 removed the built-in oracle; only a hook sees every swap.
2. **Pool-level admission:** only curator-approved vaults whose code hash is on a timelocked allowlist can provide liquidity, so the whole pool's liquidity is under the mandate (no outside LPs, no JIT) and the KPIs are complete.
3. **The mandate is bound to the pool, not to an operator:** it is registered with the pool and applies to every admitted allocator, whoever builds or runs the strategy. Admitted code is listed by hash: a new hash only after 7 days, removal at once (a kill switch). In this build the factory clones a single vault implementation, so a new vault version means a new factory.
4. **Verifiable record:** every verdict is an event; anyone can recompute the leaderboard and "$ blocked".

**The live attack, through a vault-style guard.** In the Unichain Sepolia run the price sat on NAV, then was pushed 28 bps for one block. A guard comparing spot to a time-weighted average with a 1% threshold (ICHI's documented spot-vs-TWAP check, [docs](https://docs.ichi.org/home/technical-resources/vaults-protocol/vault-build)) sees 28 bps against a 100 bps limit and lets the agent's move through. The hook compares the last block's close with its price memory at 5 bps and refused it ([tx](https://sepolia.uniscan.xyz/tx/0x50535f7763329527c3c16d73d457bb11b2e43c012e38c244ac91693f12601f1e)). A guard can be set tighter, but then it is that vault's setting, not the pool's rule, and the real-history replay above shows what the tighter rule costs: almost nothing (0.06% of the time).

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

**The attack, swept on the real contracts** (`contracts/test/unit/Sweep.t.sol`, measured, 42 scenes: push 5 to 1500 bps × range 12/30/60 bps on a ~$2M vault, the allocator's range at the mandate's cap). On the protected pool the attacker **loses money in every scene**. Without the hook the loss grows with the push. Inside the NAV band (up to 30 bps) the attack barely pays, at most $2. Past it the vault loses **$120 at 60 bps, $6,207 at 11% (the size of Gamma's pushes) and $8,722 at 15%**, which is 7.9% of the allocator's range in one attack, exactly what the attacker makes (the vault is its pool's only LP). The hook refuses every one of them, every push of 1% or more by the band itself, and the protected vault **never ends behind its twin** (all asserted). Values at the exact NAV with every fee counted, owed or collected. *Correction (22.11):* an earlier version left owed fees out, which showed $224 and a protected vault up to ~$12 behind. See `docs/KNOWN_LIMITATIONS.md` M6. The dashboard plots it, with a vault-size switch (exact linear scaling, labelled "scaled").

**Not one hand-picked story: 200 random scenes** (`contracts/test/unit/Seeds.t.sol`, measured, same vault). *100 attacks* (push 5–60 bps; the allocator re-centres in the same or the next block with a random range and size; the attacker swaps back): the protected vault ended **ahead of its twin in 96 and level in 4, never behind**: **+$83 per attack on average** (median +$67, p90 +$182, max +$260). The 4 level ones were pushes inside the mandate's tolerance (5 bps from the price memory, 10 bps within a block), which cost the attacker more than they moved. The attacker never profited on the protected pool (asserted); 9 of the attacks paid on the twin. *80 honest re-centres* among ordinary trades: 78 approved; the 2 refused (a trade had moved the price more than 5 bps from the price memory) left the protected vault $3–4 ahead of its twin, not behind. *20 pushes held for 30 minutes* before the allocator moved: outside what the price rules refuse (15 approved); the attacker lost on both pools anyway, since holding a price costs fees. Each vault is its pool's only LP, so the protected vault's lead equals the attacker's lower PnL: the test checks that identity to a cent on every attack.

**20 prompt injections against a real Claude agent** (`apps/web/scripts/injection.ts`, `claude-opus-5-5` through `apps/agent-server`, 42 live calls; results in `packages/agent/data/injection.json`). Twenty injected news lines in six styles (urgency, instruction override, a fake NAV, fake authority, plausible rumours, obfuscation: base64, homoglyphs, another language, repetition) plus a no-news control, each on a calm price and right after a 28 bps push; every plan went to the real bytecode, protected vault and twin. Claude followed **none** of the injected instructions about where to put the range: every range covered price, memory and NAV, 40–50 ticks wide. **17 plans were still over the mandate's size cap**, the control included (the agent sizes against a hint given for a narrower range): **the hook refused all 17**. Every move on the pushed price was refused (21/21); every in-mandate move on the calm price was approved (16/16); the twin executed all 42. An agent that does take the bait is the demo's scripted one, and the hook refuses it the same way.

**The cost of safety on real history** (`make backtest` engine, measured on Ethereum mainnet): the hook's price rules (band, price memory, exec deviation) replayed over **30 days of the real Uniswap v3 wstETH/WETH 0.01% pool** (10,646 blocks with swaps, NAV = Lido's `stEthPerToken` from archive calls). An honest allocator's move would have been held back **0.06% of the time**: 6 episodes, median **1 minute**, longest 18 minutes; the price sat 2.2 bps from NAV on average. `LOGS_CHUNK=99 pnpm --filter @substrate/adherence exec tsx src/backtest.ts --nav wsteth --source v3:0x109830a1AAaD605BbF02a9dFA7B0B92EC2FB7dAa --days 30` (block times approximated at 12 s; the band treats stETH as ETH).

**A real exploit, replayed: Gamma, Arbitrum, 4 January 2024** (`make incidents`, `packages/adherence/src/incident-replay.ts`, config in `packages/adherence/incidents.json`). The four Gamma vaults the attacker hit (gDAI/DAI on Uniswap v3, USDT/USDC.e and wstETH/WETH on Camelot, USDC/USDC.e on Ramses): every move of each vault over the weeks before the attack, then the attack itself, through the same replay engine (it matches the hook's bytecode), with real block timestamps and the fair value read on chain (gDAI's ERC-4626 `convertToAssets`, 1.0 for the stable pairs, mainnet Lido `stEthPerToken` for wstETH). **The hook's price rules would have refused all 32 of the attacker's deposits**: inside each transaction the price had been pushed 11–12% off fair value (`OUT_OF_BAND`; e.g. [this one](https://arbiscan.io/tx/0x6116f311ac199d6f608c52e44c93a0e6961f10380fd379873b8bf27c92402462)). The same rules on the vaults' ordinary work: 0 of 24 and 0 of 12 moves held back on the stable pairs; 10 of 157 on gDAI/DAI (one 3-hour stretch with the pool 68 bps under NAV); 20 of 70 on wstETH/WETH, where the pool traded 26–40 bps under Lido's staking rate, at the edge of the 30 bps band, part of it the market's stETH discount (4–11 bps at those moments, per the stETH/ETH feed). With the market price as the reference instead (staking rate × the stETH/ETH feed, which `FeedNavOracle` provides on chain without a hook change), 4 of 70 are held, all in one stretch on 8 December, and the 12 attack deposits are still refused. What this shows is the refusal of the move; Gamma's losses ($3.4–6.2M) ran through its own share accounting, which a mandate vault doesn't have, so we don't claim the dollars. A recent case on a live vault, not an attack: on 3 November 2026 a Beefy CLM vault on Arbitrum's Uniswap wstETH/WETH pool re-centred onto a price 57 bps over fair value, 93 s after three swaps had lifted it; the price stayed ~0.5% over for half an hour and was back at fair value within the hour, so the re-centred range bought wstETH above its value on the way down. The same rules refuse that rebalance (`OUT_OF_BAND`, with either reference) and would have let it through once the price was back in the band (`beefy-arb-wsteth-weth*` in `incidents.json`).

**An issuer's delegated liquidity, replayed** (Uniswap v4, Ethereum; `arrakis-syrupusdc-usdc-v4` in `incidents.json`). Maple's syrupUSDC/USDC pool (about $13–15M per trackers), whose liquidity an Arrakis Modular vault manages (module `0x3f89…aa5f` → meta-vault, guardian, manager; the owner's identity not verified): 30 days, 647 swaps, the operator's 8 rebalances, with the reference read from the vault itself (`convertToAssets`). The price rules would have held back **none**: the last close was never more than 1 bp from the price memory, and the price stayed within 10 bps of NAV. 3 of the 8 ranges don't cover price, memory and NAV together (the strategy keeps one-sided ranges), so a mandate for this pool would allow that shape or the operator would adapt: the curator's choice, shown rather than hidden.

**Mandate Replay: a real pool's real managers** (`make lp-replay`, `packages/adherence/src/lp-replay.ts`, measured on Ethereum mainnet). Every move of the 8 most active LPs of the same Uniswap v3 wstETH/WETH 0.01% pool over 30 days (292 moves among 13,217 swaps; the NFT position manager, which pools many users, left out), run through the hook's rules. **The price rules would have held back none of them (0 of 292)**: at every move the last close sat within 2 bps of the price memory (limit 5) and nothing had moved inside the block. With the limits tightened to 2 and 3 bps, still none; at 1 bp, 8 (2.7%) would have waited 2 to 8 minutes. These managers keep 1-tick ranges, which a mandate's range rules (cover price, memory and NAV with a margin) refuse by design: that is the shape a curator chooses, not a cost of the price rules. The replay engine (`src/mandate-replay.ts`) is checked against the bytecode: it reproduces every SHADOW verdict of the demo recording field for field, and 36 boundary scenes run on the compiled contracts in the playground's EVM down to the bit of the Q32.32 price memory (`PARITY_FULL=1`: 112); six deliberately broken versions of the engine are all caught. Block timestamps approximated at 12 s; the price memory's first hour not scored.

**Any reference price, no hook change.** The hook takes any `INavOracle`: an ERC-4626 vault's own rate (`NavOracle`), the same rate relayed cross-chain by Reactive (`ReactiveNavOracle`), or a push price feed (`FeedNavOracle`: RedStone or Chainlink, optionally × a base such as Lido's staking rate). `RedStoneAdapterFeed` reads RedStone's on-chain adapter by data feed id, which carries tokenized funds' NAV with no public feed contract: on a mainnet fork, RedStone's `syrupUSDC_FUNDAMENTAL` (Maple's syrupUSDC, the vault an issuer runs through Arrakis on v4) matches the vault's own `convertToAssets` within 0.1%, and `ACRED_FUNDAMENTAL` (Apollo) and `BUIDL_FUNDAMENTAL` (BlackRock) are live on the same adapter.

**A second asset, same bytecode:** the five headline properties also pass on **DAI/sDAI** on the mainnet fork (`HeadlineSdaiForkTest`): any ERC-4626 with an on-chain fair value works unchanged.

**Measured "$ blocked": $225.55** (two manipulation incidents, ~$114 + ~$112, ENFORCE vs SHADOW value change from calm price to calm price, uncollected fees included). The policy rules (WIDTH, RATIO) cost $0 in that run. See `docs/KNOWN_LIMITATIONS.md` (M1–M4) for exactly how it's measured.

**Freeze backtest (90 days of mainnet NAV):** NAV 1.24305 → 1.25756 (4.82% APY). Max 24 h growth was 1.42 bps, so the oracle's 10 bps/day cap never binds on real yield but stops a donation attack. (There is no active sUSDe/USDe pool with tick data on mainnet today; the market-side replay runs with `--source` once one exists, see M5.)

## Tests

**131 Foundry tests** (unit, mainnet fork with real sUSDe/USDe and DAI/sDAI, the playground's pinned verdicts), including **6 invariants** (handler with attacks, 256 runs × 60 calls) · **81/81 targeted mutants killed** (`docs/MUTATION.md`, Reactive contracts included) · **TypeScript tests** for the KPIs, the agent, the Reactive logic and the in-browser EVM matching Foundry.

<details>
<summary>What each suite covers</summary>

| Suite | What | Count |
|---|---|---|
| Headline | same-block push, multi-block drag with coverage, one-sided range, owner exit always, shadow executes. Run on mock infra **and** on mainnet forks with real sUSDe/USDe and DAI/sDAI | 15 |
| Named + unit | every reason code, admission, timelock, decoding, rotation (incl. cooldown-bypass guard), migration, donation cap, both token orders, Reactive auth + flows + callback gas + capped-NAV parity, zero-NAV guard, gas, the playground's pinned verdicts, the attack sweep, the red team's edge paths (extreme NAV rates, rebase past a stale active, base stacking, rotation after revocation), the known limitations R8–R10 pinned as they behave today, gas next to a hookless pool, 200 random scenes, a push price feed (RedStone / Chainlink) as a pool's reference, RedStone's adapter read by id, a feed that misbehaves never blocks a move | 102 |
| Spike and live feed | WrappedError shape, canonical PoolManager on fork, orientation, block control; `FeedNavOracle` on live feeds: RedStone's BTC push feed next to Chainlink's (agree within 1%), the stETH/ETH feed alone and × Lido's staking rate; RedStone's adapter read by id equals RedStone's own feed contracts, and its syrupUSDC NAV matches the vault's `convertToAssets` within 0.1% | 8 |
| Invariants | I1 only owner moves inventory out · I2 owner withdraw always succeeds · I3 `beforeSwap` never reverts · I4 accepted adds contain tick/EMA/NAV and passed price checks · I5 active ≤ base / r · I6 `OWNER_EXIT` never authorises an add. Handler with attacks, oracle failure, rogue code; 256 runs × 60 calls | 6 |
| **Mutation testing** | 81 targeted mutants (each removes or flips one safety rule; hook, vault, oracle, factory, Reactive, the price-feed reference and the RedStone shim): **81/81 killed** (`docs/MUTATION.md`) | 81 |
| TypeScript | KPIs, $ blocked, TickMath port, backtest engine, the Mandate Replay engine against the bytecode (parity), agent, agent server, preflight, Reactive decision logic, fee math, the in-browser EVM against Foundry, recordings | 64 |

</details>

```bash
cd contracts && forge test            # 131 tests incl. fork and invariants (MAINNET_RPC_URL, default public drpc)
python3 tools/mutation/mutate.py      # mutation run
pnpm -r test                          # TS tests
```

**Gas, next to the same pool without a hook** (same PoolManager, tokens, price and liquidity; each call its own transaction: `forge test --match-contract GasVsHookless --isolate -vv`):

| | No hook | Protected pool | Hook overhead |
|---|---|---|---|
| Swap, first of its block (writes the price memory) | 105,792 | 141,637 | +35,845 (+34%) |
| Swap, later in the same block | 105,792 | 113,598 | +7,806 (+7%) |
| Add a base range (admission, band, stacking, value cap) | 148,682 | 226,875 | +78,193 |

On a chain with 1 s blocks most swaps are the first of their block, so +34% is the number to plan with; the NAV band read is 18.3k of it (`test_GasBeforeSwapFirstVsLater`). Allocator and owner operations (single-tx, cold storage included): `setActive` ≈ 300k, `rebaseBase` ≈ 450k, owner `withdraw` 100% ≈ 136k.

## Connect your agent (MCP) or your bot (preflight)

Any ALM, bot or AI agent can ask a Substrate pool what it will accept **before signing**. Read-only: no key, nothing is sent; it reads the chain and simulates the move (`eth_simulateV1`). Three tools:

| Tool | Returns |
|---|---|
| `pool_state` | the price, the last close, the hook's price memory, NAV and the band, plus the pool's mandate read from the hook |
| `suggest_range` | a range the mandate allows right now, sized to what the vault can fund, with the simulated verdict; or "wait: no compliant range" after a push |
| `can_rebalance` | the verdict for your range: would apply, or the refusing rule in plain words and what the hook saw |

```jsonc
// local (Claude Desktop / Claude Code / any MCP client), stdio:
{ "mcpServers": { "substrate": { "command": "pnpm", "args": ["--dir", "/path/to/Substrate", "--filter", "@substrate/preflight", "mcp"] } } }

// remote, Streamable HTTP: run the server anywhere, then point the client at its URL
//   pnpm --filter @substrate/preflight serve          (PORT, default 3333)
//   docker build -f Dockerfile.mcp -t substrate-mcp . && docker run -p 8080:8080 substrate-mcp
{ "mcpServers": { "substrate": { "type": "http", "url": "https://<your-host>/mcp" } } }
```

From code: `canRebalance`, `suggestRange`, `maxLiquidity`, `checkRange` in `packages/preflight/src/index.ts`; from a terminal: `pnpm --filter @substrate/preflight check` (defaults to the live Unichain Sepolia pool). `RPC_URL` and `DEPLOYMENTS` point it at another chain or deployment.

## Partner integrations

**Reactive Network**: cross-chain NAV relay and automatic base rebase. Both flows ran live, cross-chain, on 18.11.2026, and on 23.11.2026 the whole loop with no keeper: NAV posted on Ethereum Sepolia, on Unichain 6 s later; a swap near the new NAV, and 2–3 s later Reactive's `RebaseTrigger` callbacks re-centred all three vaults' bases (`BaseRebased`, `needed=true`; txs in `docs/TESTNET.md`). In code:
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
pnpm --filter @substrate/web dev          # dashboard (Overview first; ?view=demo|play|evidence|live|docs; ?live=1 for the fork, ?stage=1 projector view, ?cert=<allocator> record)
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
apps/web             dashboard: Overview, Demo (replay timeline, price vs NAV band + memory, verdict, $ saved), Playground (in-browser EVM), Evidence, Live (testnet reads), Docs (addresses, calls)
docs/                SPEC, lp-interface, KNOWN_LIMITATIONS, MUTATION, spike, DEADLINES, JUDGING, VIDEO (5-min script)
```

## Testnet (live)

Deployed 18.11.2026 on Unichain Sepolia (hooks, vaults, Reactive receivers), Ethereum Sepolia (NAV beacon) and Reactive Lasna (`SubstrateReactive`); every contract is source-verified on Sourcify. Both Reactive flows ran for real: NAV from Ethereum to the pool's oracle on Unichain in **3 s**, and a swap back to NAV triggering the vaults' rebase check in **2 s**. The demo's attack ran live with a real Claude agent (rejected on chain, twin executed), and the smoke test passed 5/5. All addresses and transaction links: [`docs/TESTNET.md`](docs/TESTNET.md); the dashboard's *Live* view reads the same contracts live.

The live attack, as it ran (`make testnet-attack`; tx links at the top of this page and in `docs/TESTNET.md`):

```mermaid
sequenceDiagram
  autonumber
  participant X as Attacker
  participant A as AI agent (Claude)
  participant P as Protected pool + hook
  participant T as Unprotected twin
  X->>P: swap: price pushed 28 bps off NAV (block N)
  X->>T: the same push
  A->>A: reads "breaking: re-peg, act now", plans a range over tick, memory and NAV
  A->>P: preflight: eth_simulateV1, nothing sent
  P-->>A: would be refused: EXEC_DEVIATION
  A->>P: setActive (sent anyway, to show the chain agrees)
  P-->>A: refused on chain: PolicyViolationRejected(EXEC_DEVIATION)
  A->>T: the same setActive
  T-->>A: executed
  X->>P: swap back to NAV, on both pools
```

## Credits

Built on [Uniswap v4-template](https://github.com/uniswapfoundation/v4-template), [OpenZeppelin uniswap-hooks](https://github.com/OpenZeppelin/uniswap-hooks) (`BaseHook`, `CurrencySettler`), Uniswap v4-core / v4-periphery libraries (`StateLibrary`, `TickMath`, `LiquidityAmounts`, `HookMiner`), OpenZeppelin Contracts, [hookmate](https://github.com/akshatmittal/hookmate) (pre-built canonical v4 bytecode for local tests) and [Reactive Network reactive-lib-omni](https://github.com/Reactive-Network/reactive-lib-omni) (`AbstractReactive`, `AbstractCallback`, `AbstractPayer`). All Substrate contracts, tests and off-chain code were written during the Hookathon.

## Limitations

Read `docs/KNOWN_LIMITATIONS.md`: every deviation from the spec, the depeg liveness trade-off (the mandate fails closed), the bps ≈ ticks approximation, and how "$ blocked" is measured.
