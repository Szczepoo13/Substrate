# Substrate: a mandate for every rebalance on a Uniswap v4 pool

[![ci](https://github.com/Szczepoo13/Substrate/actions/workflows/ci.yml/badge.svg)](https://github.com/Szczepoo13/Substrate/actions/workflows/ci.yml) **Try it, no install:** [dashboard and playground](https://szczepoo13.github.io/Substrate/?view=play) · **Built for** UHI11, *Active Management & Curation* · **Partners:** Reactive Network (live, cross-chain) · Unichain (deployed on Unichain Sepolia) · Chainlink (Data Feeds as a reference price)

**For token issuers whose DEX liquidity someone else runs.** A yield stablecoin, a liquid staking token or a tokenized fund hands its pool liquidity to a market maker, a bot or an AI agent. Today the pool accepts any rebalance that operator makes, even onto a price an attacker pushed one block earlier. Substrate is a Uniswap v4 hook that checks every liquidity move against the issuer's rules (the **mandate**) and refuses the bad ones before they execute. Swaps are never blocked, and the owner can always withdraw.

- **Refused on chain, live.** An attacker pushed the price on Unichain Sepolia, a real Claude agent proposed a range anyway, and the hook refused it ([tx](https://sepolia.uniscan.xyz/tx/0x50535f7763329527c3c16d73d457bb11b2e43c012e38c244ac91693f12601f1e)). The unprotected twin pool executed the same move ([tx](https://sepolia.uniscan.xyz/tx/0x231ff7de9df0f0c8b3a0b75d8d42edc238301b46b619975e470fa7a3b2392d61)). The fair value came over from Ethereum through Reactive Network in 3 seconds.
- **A real exploit.** All 32 deposits the Gamma attacker made into four vaults on 4 January 2024 would have been refused. Each came right after a flash-loan push of 11 to 12% ([replay](docs/RESULTS.md#a-real-exploit-replayed-gamma-arbitrum-4-january-2024)).
- **What a push like that takes.** Without the hook, one 11% push takes **$310,343** from a $100M vault, measured on the compiled contracts. With the hook it is refused and the attacker loses money.
- **What it costs honest operators.** The hook's price rules would have held back none of 292 real moves by the 8 most active managers of Uniswap's wstETH/WETH pool over 30 days.

**Closed or open, the curator's choice.** A closed pool takes liquidity only from approved vaults, so all of it is under the mandate. An open pool lets anyone provide liquidity as on any v4 pool, and every managed vault is still checked on every move.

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
| Over 100 random attacks the attacker never profits on the protected pool; only pushes within tolerance pass | `test_SeedsFastAttacksNeverPay` | PASS |
| New vault code waits 7 days, and re-queueing can't restart the wait; in a closed pool only admitted code can add liquidity | `test_TimelockedImplementation`, `test_CloneOfOtherImplRejected`, `test_R3_QueueRefusesAListedHash`, `test_ClosedPoolRefusesOutsideLps` | PASS |
| In an open pool anyone may provide liquidity, and every vault the factory made is still checked: a revoked one is refused, not waved through | `invariant_I7_OutsideLpsNeverTouchTheMandate`, `test_VaultStillUnderTheMandate`, `test_RevokedVaultIsNotAnOutsider` | PASS |
| Capital under a mandate migrates only to a vault on the same pool, never onto the unprotected twin | `test_R10_MigrateOnlyWithinTheSamePool` | PASS |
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

**Closed or open pool** (`createMandatePool` or `createOpenMandatePool`, fixed at creation and part of the mandate's hash). In a **closed** pool only approved vaults provide liquidity, so every LP in the pool is under the mandate and every move is on the record. In an **open** pool anyone may provide liquidity as on any v4 pool: outside LPs manage their own money, so the mandate doesn't apply to them, and every vault the factory made is still checked on every move. A vault the curator revoked is refused in both, never waved through as an outside LP (`invariant_I7_OutsideLpsNeverTouchTheMandate`, `test_RevokedVaultIsNotAnOutsider`). Open suits a token that already has public LPs and wants its own treasury liquidity managed under rules. Closed suits an issuer that supplies all of the pool's liquidity itself.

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
2. **Pool-level admission:** a vault moves liquidity only if the curator approved it and its code hash is on a timelocked allowlist. In a closed pool nobody else can provide liquidity, so all of it is under the mandate (no outside LPs, no JIT) and the KPIs are complete. In an open pool anyone else LPs as usual, with their own money, and the managed vaults are still checked.
3. **The mandate is bound to the pool, not to an operator:** it is registered with the pool and applies to every admitted allocator, whoever builds or runs the strategy. Admitted code is listed by hash: a new hash only after 7 days, removal at once (a kill switch). In this build the factory clones a single vault implementation, so a new vault version means a new factory.
4. **Verifiable record:** every verdict is an event; anyone can recompute the leaderboard and "$ blocked".

**The live attack, through a vault-style guard.** In the Unichain Sepolia run the price sat on NAV, then was pushed 28 bps for one block. A guard comparing spot to a time-weighted average with a 1% threshold (ICHI's documented spot-vs-TWAP check, [docs](https://docs.ichi.org/home/technical-resources/vaults-protocol/vault-build)) sees 28 bps against a 100 bps limit and lets the agent's move through. The hook compares the last block's close with its price memory at 5 bps and refused it ([tx](https://sepolia.uniscan.xyz/tx/0x50535f7763329527c3c16d73d457bb11b2e43c012e38c244ac91693f12601f1e)). A guard can be set tighter, but then it is that vault's setting, not the pool's rule, and the real-history replay above shows what the tighter rule costs: almost nothing (0.06% of the time).

It doesn't stop swaps from being sandwiched (traders can always trade); it stops **liquidity** from being moved onto a pushed price.

## Results

Every number below is measured, on the compiled contracts or on real chain data. The full write-up of each study, with its source and the command that reruns it, is in [docs/RESULTS.md](docs/RESULTS.md).

| Study | What it found | Source |
|---|---|---|
| **The attack, swept** (42 scenes on four vault sizes, about $2M to $100M, each its own run) | Without the hook an 11% push takes $6,207 from a $2M vault and $310,343 from a $100M one in one attack. With it every push of 1% or more is refused by the band, and the attacker never profits on the protected pool. | `contracts/test/unit/Sweep.t.sol` |
| **200 random scenes** | In 100 random attacks the protected vault ended ahead of its twin in 96 and level in 4, never behind. 78 of 80 honest re-centres approved. | `contracts/test/unit/Seeds.t.sol` |
| **Gamma's exploit, replayed** (Arbitrum, 4 January 2024) | All 32 attack deposits refused (`OUT_OF_BAND`). On the vaults' ordinary moves before it, 0 of 24 and 0 of 12 held back on the stable pairs. | `make incidents` |
| **Arrakis V1 WETH/ENS exploit** (Ethereum, 23 August 2026, about $7k) | The vault added its liquidity at a price pushed to the pool's minimum tick, inside the attack transaction. Refused by the in-block rule alone (919,332 ticks in one block, limit 10). | [the attack tx](https://etherscan.io/tx/0x6ae3af4b2f25a56594de99cfb31369150dd9ac059c49efe04b9e3e0163dbc672) |
| **Mandate Replay** (Uniswap v3 wstETH/WETH, 30 days, 8 most active LPs) | The price rules hold back 0 of 292 real moves. | `make lp-replay` |
| **The cost of safety** (same pool, 30 days of swaps) | An honest move would have waited 0.06% of the time, median 1 minute. | `make backtest` |
| **An issuer's delegated liquidity** (Maple syrupUSDC/USDC on v4, run by an Arrakis vault) | 0 of the operator's 8 rebalances held back by the price rules. | `incidents.json` |
| **20 prompt injections against a real Claude agent** | No injected line moved a range. 17 plans were over the size cap, and the hook refused all 17. | `apps/web/scripts/injection.ts` |
| **The demo run** (mainnet fork, two attacks, three allocators) | 2 of 2 attacks stopped. The twin ended $225.55 behind, from 28 bps pushes on vaults of about $3.6M. | `make demo` |

## Tests

**158 Foundry tests** (unit, mainnet fork with real sUSDe/USDe and DAI/sDAI, the playground's pinned verdicts), including **7 invariants, run on a closed and an open pool** (handler with attacks and an outside LP, 256 runs × 60 calls) · **91/91 targeted mutants killed** (`docs/MUTATION.md`, Reactive contracts included) · **76 TypeScript tests** for the KPIs, the agent, the Reactive logic, the mandate builder and the in-browser EVM matching Foundry.

<details>
<summary>What each suite covers</summary>

| Suite | What | Count |
|---|---|---|
| Headline | same-block push, multi-block drag with coverage, one-sided range, owner exit always, shadow executes. Run on mock infra **and** on mainnet forks with real sUSDe/USDe and DAI/sDAI | 15 |
| Named + unit | every reason code, admission, timelock, decoding, rotation (incl. cooldown-bypass guard), migration, donation cap, both token orders, Reactive auth + flows + callback gas + capped-NAV parity, zero-NAV guard, gas, the playground's pinned verdicts, the attack sweep, the red team's edge paths (extreme NAV rates, rebase past a stale active, base stacking, rotation after revocation), the fixes R2, R3, R9 and R10 (a gas-burning oracle, re-queueing, a stacked range on the twin, migration to another pool) and R8 pinned as it behaves today, open pools (an outside LP adds and removes freely, a revoked or unapproved vault is still refused, outside liquidity can't inflate a vault's base, the hash covers oracle, orientation and openness), the attack sweep on four vault sizes, gas next to a hookless pool, 200 random scenes, a push price feed (RedStone / Chainlink) as a pool's reference, RedStone's adapter read by id, a feed that misbehaves never blocks a move | 121 |
| Spike and live feed | WrappedError shape, canonical PoolManager on fork, orientation, block control; `FeedNavOracle` on live feeds: RedStone's BTC push feed next to Chainlink's (agree within 1%), the stETH/ETH feed alone and × Lido's staking rate; RedStone's adapter read by id equals RedStone's own feed contracts, and its syrupUSDC NAV matches the vault's `convertToAssets` within 0.1% | 8 |
| Invariants | I1 only owner moves inventory out · I2 owner withdraw always succeeds · I3 `beforeSwap` never reverts · I4 accepted adds contain tick/EMA/NAV and passed price checks · I5 active ≤ base / r · I6 `OWNER_EXIT` never authorises an add · I7 outside LPs never touch the mandate (refused by a closed pool, free in an open one, never change a vault's record). Handler with attacks, oracle failure, rogue code and an outside LP; 256 runs × 60 calls, on a closed and on an open pool | 14 |
| **Mutation testing** | 91 targeted mutants (each removes or flips one safety rule; hook, vault, oracle, factory, Reactive, the price-feed reference, the RedStone shim, open pools and the 24.11 fixes): **91/91 killed** (`docs/MUTATION.md`) | 91 |
| TypeScript | KPIs, $ blocked, TickMath port, backtest engine, the Mandate Replay engine against the bytecode (parity), agent, agent server, preflight, Reactive decision logic, fee math, the in-browser EVM against Foundry, the mandate builder (the published replays reproduced at the demo's rules, a pool registered with the visitor's rules on the contracts), recordings | 76 |

</details>

```bash
cd contracts && forge test            # 158 tests incl. fork and invariants (MAINNET_RPC_URL, default public drpc)
python3 tools/mutation/mutate.py      # mutation run
pnpm -r test                          # TS tests
```

**Gas, next to the same pool without a hook** (same PoolManager, tokens, price and liquidity; each call its own transaction: `forge test --match-contract GasVsHookless --isolate -vv`):

| | No hook | Protected pool | Hook overhead |
|---|---|---|---|
| Swap, first of its block (writes the price memory) | 105,792 | 141,637 | +35,845 (+34%) |
| Swap, later in the same block | 105,792 | 113,598 | +7,806 (+7%) |
| Add a base range (admission, band, stacking, value cap) | 148,682 | 226,875 | +78,193 |

On a chain with 1 s blocks most swaps are the first of their block, so +34% is the number to plan with; the NAV band read is 18.3k of it (`test_GasBeforeSwapFirstVsLater`).

**Who pays, and how much.** The trader, on the first swap of each block, because that swap writes the price memory. In dollars, at the gas prices and the ETH price of 24.11.2026 (Unichain 0.0015 gwei, Ethereum 0.30 gwei, ETH $1,686 by Chainlink): **about $0.0001 per swap on Unichain** and about 2 cents on Ethereum. A later swap in the same block adds about a fifth of that. Allocator and owner operations (single-tx, cold storage included): `setActive` ≈ 300k, `rebaseBase` ≈ 450k, owner `withdraw` 100% ≈ 136k.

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

**Unichain**: the protected pool, its twin, both hooks, the factory, the vaults and the Reactive receivers are deployed and source-verified on Unichain Sepolia since 18.11.2026; the live attack with a real Claude agent (refused on chain, the twin executed it) and Reactive's callbacks ran there. The price memory is time-weighted (τ = 10 min), so Unichain's 1-second blocks don't make it easier to drag. In code:
- `contracts/script/DeployTestnet.s.sol` (`make testnet`): the Unichain Sepolia deployment, with the canonical v4 PoolManager there; addresses in `contracts/deployments/unichain-sepolia.json` and `docs/TESTNET.md`.
- `contracts/src/libraries/LocalEma.sol`: the time-weighted price memory the hook keeps per pool.
- `apps/web/src/components/OnTestnet.tsx`: the dashboard's *Live* view, which reads the Unichain Sepolia contracts.

**Chainlink**: a Chainlink Data Feed can be a pool's reference price, with no change to the hook. `FeedNavOracle` reads the feed's `latestRoundData`, optionally multiplies it by a base rate (for example Lido's staking rate times the market stETH/ETH price), and fails closed on a stale, zero, negative or out-of-order answer. Tested on a mainnet fork against Chainlink's live STETH/ETH and BTC/USD feeds. The Gamma wstETH replay's market reference is Chainlink's STETH/ETH feed. The testnet pool uses Reactive's relay instead, so Chainlink is not part of the live testnet deployment. In code:
- `contracts/src/FeedNavOracle.sol`: the feed reader (`IPriceFeed`, Chainlink's AggregatorV3 interface).
- `contracts/test/fork/FeedNavOracleFork.t.sol`: the live Chainlink feeds on a mainnet fork; `contracts/test/unit/FeedNavOracle.t.sol`: every way a feed can misbehave.
- `packages/adherence/src/nav-series.ts`: the STETH/ETH series read from Chainlink's feed for the replay.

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
