# Known limitations and spec deviations

Every deviation from `docs/SPEC.md` is listed here with the reason. All of them are conservative (they reject more, never less) unless noted.

## Process

| # | Item | Why |
|---|---|---|
| P1 | The design document (v3.8) that `docs/SPEC.md` refers to is not in the repository; the implementation follows `docs/SPEC.md`, and every deviation from it is listed below. | The spec is the complete coding reference. |
| P2 | Node 23.11 in the dev environment (spec says Node 24). | Installed version. `engines` is set to `>=23`. |
| P3 | Local unit tests (chain 31337) use hookmate's **pre-built canonical PoolManager bytecode** (`V4PoolManagerDeployer`). | Fast tests without an RPC. We never compile `PoolManager.sol`. Fork tests and `make deploy` use the canonical `0x0000…4444c5` on chain id 1. |

## Contracts

| # | Deviation | Reason / effect |
|---|---|---|
| C1 | `createMandatePool(assetToken, yieldToken, m, oracle)`: the factory takes the tokens **by role** and sorts them; `registerPool` gets an extra `yieldIsCurrency1` flag. | The spec signature `(c0, c1, …)` doesn't say which token is the yield token, and on the testnet the destination sUSDe isn't an ERC-4626 (NAV comes via Reactive), so orientation can't be inferred from the token. |
| C2 | **Base stacking check** (`RANGE_STACKED` on salt 0): a new base range is rejected while the old base still has liquidity. | Spec only lists it for the active range. Without it the hook would value only the newest base, so the cap and ratio could be bypassed with stacked bases. |
| C3 | `BadSalt` is also enforced on **remove** (non-zero delta, non-owner-exit). | Consistency; admitted code only uses salts 0/1. |
| C4 | `registerPool` validates the mandate (`BadMandate`): r > 0, tau > 0, 0 < minWidth ≤ maxWidth ≤ bandWidth + 2·drift, drift ≥ 0, margin ≥ 0. | Matches the constraint written in the `Mandate` struct comment. |
| C5 | REBASE funds the new base with **r/(r+1)** of the idle (unreserved) tokens, not all of it. | Otherwise the base swallows every token and the allocator can never fund an active range (found by the first smoke test). |
| C6 | REBASE **skips the active re-add** (tokens stay idle) when the old active range no longer contains tick, EMA and NAV ± margin. | The hook would reject the re-add and fail the whole rebase, blocking the Reactive auto-rebase forever because of one stale active range. |
| C7 | REBASE keeps 10 bps headroom under the ratio and under the cap (`r/(r+1)·maxLpValue`). | Rounding between vault and hook valuation can't then fail the hook's exact check. |
| C8 | Base **remove** has no price checks (as in SPEC §6). It's only reachable with `REBASE`, which then re-adds a base that IS price-checked in the same unlock. | As specified. |
| C9 | The EMA is valued as `floor(ema)` → `getSqrtPriceAtTick` for ratio/cap values; containment uses `floor(ema)` for the low side and `ceil(ema)` for the high side; the exec-deviation check compares in Q32.32. | Rounding never favours the allocator. |
| C10 | `beforeSwap` anchors the EMA to the band only when the oracle read succeeds **and is fresh**. A stale or reverting oracle → unanchored step. | The lazy view in `before*Liquidity` uses the same rule, so view == write (tested). |
| C11 | The vault caps the oracle `update()` call at 300k gas and emits `OracleUpdateFailed` / `CooldownResetFailed` instead of swallowing silently. | A hostile or broken oracle can't block `withdraw`/`migrateTo` (I2). |
| C12 | `withdraw(bps)` collects **all** accrued fees of both positions (v4 pays all fees owed on any modify), not `bps` of them. | v4 behaviour; owner gets slightly more on a partial exit. |
| C13 | Hook constructor takes an optional **`genesisCodehash`**: the vault implementation known at deployment is active immediately; every later implementation still goes through the 7-day queue. The fork deploy passes 0 and queues + warps as SPEC §8 says; the testnet deploy uses genesis. | A testnet can't warp 7 days, and nobody can have deposited before the hook exists, so the timelock protects nothing at genesis. |
| C15 | **Cooldown reset on rotation is limited** (code-review finding): `setAllocator` to the same address does nothing, and the hook allows one `resetCooldown` per `activeCooldown` (`CooldownResetTooSoon`, recorded by the vault as `CooldownResetFailed`; the rotation itself still happens). | Otherwise an owner (or owner + MM) could call `setAllocator` before every move and erase the curator's cooldown. Residual: a real rotation still lets the new allocator act at once, so at most **one extra** active change per cooldown window (the owner chose a new operator). |
| C16 | `PolicyViolationRejected` has an extra last field `uint8 action` (0 = REBALANCE from `setActive`, 2 = REBASE from `rebaseBase`). | Off-chain "$ blocked" must count refused allocator moves only, not a public/Reactive rebase refused while the price memory catches up. |
| C17 | `NavOracle.update()` / `ReactiveNavOracle.receiveRate` **ignore a raw rate outside [1e9, 1e27]** (e.g. 0 from a broken vault) instead of storing it (`NavIgnored` / `CheckpointIgnored`). | A falling rate is otherwise accepted as-is (SPEC §5), but a stored 0 could never grow back (the cap is relative) and would brick the pool's band forever. |
| C18 | `SubstrateReactive` keeps the NAV **as the destination oracle will store it** (`cappedRate`: same growth cap, monotonic timestamps), not the raw post. | Otherwise, after a large NAV jump, the RVM would measure swaps against an uncapped NAV the hook doesn't use and miss rebase triggers for days. |
| C14 | Reactive receivers: `ReactiveNavOracle.receiveRate` ignores non-increasing timestamps and clamps future ones to `block.timestamp`; `RebaseTrigger` ignores non-factory vaults. Both revert only on auth (callback proxy + expected callback sender, see C19). | Monotonic NAV, and a bad trigger only costs gas. |
| C19 | **Reactive Network "Omni" API** (`reactive-lib-omni` 3ade0dc, May 2026) instead of the legacy `reactive-lib` the spec was written against: the system contract is `0x8888…8888` (it holds subscriptions, calls `react()` and takes `requestCallbackV_1_0`), there is no separate RVM copy, and the callback proxy injects **the reactive contract's address**, not the deployer. The receivers are bound to SubstrateReactive's Lasna address, predicted from the deployer's Lasna nonce when the receivers are deployed; `DeployReactive` re-checks the prediction and refuses to deploy anywhere else. | Found on the live testnet: subscriptions made through the legacy `0xfffFfF` registered but stayed inactive (`rnk_getFilters`: RvmId 0, Active false), so no callback ever arrived. Same flows, same checks; only the transport changed. If anything else is sent from the key on Lasna between `make testnet` and `make reactive`, the receivers must be redeployed. The binding is immutable on purpose: a settable sender would let its owner feed the pool's NAV. A CREATE2 deploy (address independent of the nonce) would make it less fragile, but Lasna has no deterministic deployer at `0x4e59…956C`; for a production chain that is the way to do it. |

## Testnet operations (learned on the live deploy, 18.11.2026)

| # | Item |
|---|---|
| T1 | **Ethereum Sepolia reprices state creation**: the node estimates ~6.6x what forge 1.4.2's local EVM does (3.32M vs 505k gas for `MockUSDe`), so a forge-estimated deploy ran out of gas. `make testnet-origin` passes `--gas-estimate-multiplier 1000`. Unichain Sepolia and Lasna still match the local estimate. |
| T2 | Public RPCs are load-balanced and briefly inconsistent: publicnode Sepolia returned "block not found" mid-script, and the official Unichain Sepolia RPC returned a nonce one ahead (flashblocks), which makes forge abort with "EOA nonce changed unexpectedly". Defaults are now `sepolia.gateway.tenderly.co` and `unichain-sepolia-rpc.publicnode.com`; `make testnet-setup` re-runs pools/vaults/seed on their own. |
| T3 | `make` no longer echoes commands that carry `PRIVATE_KEY` (they're prefixed with `@`). |
| T5 | `make testnet-fork` used to write the live `deployments/unichain-sepolia.json` and then move it; DeployTestnet now takes `DEPLOYMENTS_OUT`, so the rehearsal writes `local-unichain-fork.json` and never touches the live file. |
| T6 | The testnet mock tokens sort **sUSDe before USDe** (CREATE addresses), so on Unichain Sepolia sUSDe is currency0 and a discount is a LOWER tick, unlike mainnet (USDe is currency0). The hook, the Reactive contract (`yieldIsCurrency1`), the smoke test and the dashboard handle either order (`OrientationPool.t.sol`); `testnet-attack` mirrors the ticks for the AI agent, whose prompt assumes the mainnet orientation, and maps its plan back. |
| T4 | The live AI agent (`claude-opus-5-5`) did **not** take the "re-peg, act now" bait: it proposed a range covering tick, EMA and NAV. The hook still refuses it (`EXEC_DEVIATION`, the price is 28 bps from the price memory), which a careful agent can't see. The demo's replay fixture plays the gullible agent on purpose. |

## Found in the pre-submission review (19.11.2026), documented rather than changed before the deadline

| # | Item | Why it stays for now |
|---|---|---|
| R1 | The price memory's drag clamp limits each **sample**, not each second (`LocalEma`): its top speed is `maxMovePerSec·dt/(dt+τ)`. With sparse swaps (one every few minutes) the clamp hardly binds; in a busy 1 s-block pool a real repricing takes longer to be learnt (hours for ~15 bps), and allocator moves fail `EXEC_DEVIATION` meanwhile (the owner's exit is never affected). Clamping the step itself (`|next − ema| ≤ maxMovePerSec·dt`) removes the dependence on sampling. | A change to the core price memory; it needs retuning and a new round of the invariants and mutation tests. |
| R2 | `beforeSwap` reads the band through `try this.bandOf(id)`, which forwards 63/64 of the gas. An oracle that burns gas could leave too little for the memory write, so the swap would run out of gas unless ~320k reaches the hook. The oracles in this repo (`NavOracle`, `ReactiveNavOracle`) are bounded views; the curator picks the oracle when creating the pool. Fix: `this.bandOf{gas: 50_000}(id)`. | A change to the deployed hook's bytecode (the testnet and Sourcify-verified hook would no longer match the repo). |
| R3 | `queueImplementation` on a code hash that is already active resets its activation time (another 7-day wait for new vaults of that code; existing vaults keep working). | Owner-only; a revert-if-already-active belongs with R2's change. |
| R4 | `mandateHash` covers the mandate struct but not the oracle address or the token orientation, which also define the band. | Informational; pools are registered by the factory with both. |
| R5 | `RebaseTrigger` emits `Triggered(ok=true)` when `rebaseBase` didn't revert, including when the vault soft-rejected the rebase (`PolicyViolationRejected`, `action = REBASE`). | The vault's own event is the authoritative record; the trigger's flag only says the call went through. |
| R7 | `ReactiveNavOracle.receiveRate` clamps a future `ts` to the destination's `block.timestamp`; `SubstrateReactive` keeps the origin `ts`. If a callback ever landed in a destination block timestamped before the origin block, the two clocks (and the NAV each derives from them) would differ slightly. In practice delivery comes seconds after the origin block (3 s measured), so the destination clock is ahead. | Only affects the rebase-trigger heuristic; `RebaseTrigger` and the vault re-check everything on chain. |
| R6 | `SubstrateReactive` used to request a (paid) callback for every `NavPosted`, including repeated or broken posts the oracle then ignores; `NavBeacon.poke` is public, so anyone could run up the receiver's callback debt. **Fixed in the repo** (such posts are neither tracked nor relayed, `test_ReactIgnoresPostsTheOracleWouldIgnore`); the instance live on Lasna since 18.11 predates the fix. | Redeploying the Lasna contract means redeploying the receivers (C19), which needs more lREACT than the test wallet holds. |

## Off-chain measurement

| # | Item |
|---|---|
| M1 | Vault holdings in recordings include **uncollected fees** (ported `getFeeGrowthInside` + position fee accounting). Without them a vault that rebalances "earns" fees it merely collected, which made the first "$ blocked" negative. |
| M2 | All money KPIs are **USD at NAV** (USDe 1:1, sUSDe × NAV). PnL is chained frame to frame and **skips steps with a deposit, withdrawal or migration** of that vault. |
| M3 | **"$ blocked" is per incident**: for each ENFORCE rejection, the same allocator's ENFORCE vs SHADOW value change from the last calm frame before it (price within 2 ticks of NAV) to the first calm frame after it. Only price/oracle reasons (manipulation) count; WIDTH/RATIO/COOLDOWN/CAP are reported separately as "policy cost". The whole-run difference is reported too. |
| M4 | In the demo the gullible agent and the fooled range bot put a **tight, all-in** range on the pushed price. With a plan that still covered the old range (same liquidity), the measured harm was ~$0: the LP gains on the push what it gives back on the way down. The harm comes from concentrating at the manipulated price, which is what the scene shows. |
| M5 | Freeze backtest: mainnet has **no active sUSDe/USDe pool with tick data** (Uniswap v3 pools at 1/5/30 bp have zero liquidity; no Curve NG pool). The backtest reports the NAV series (APY, whether the oracle growth cap ever binds) and runs the full rule replay when a market source is found (`--discover` for v4 pools, or `--source`). Block timestamps are approximated as 12 s/block. |

## Economic / design limits (documented, not bugs)

| # | Limit |
|---|---|
| E1 | **Liveness under a real depeg.** If the market price sits outside the NAV band for a long time (for example sUSDe −60 bps during a redemption run), no active range and no new base can satisfy the mandate. Allocator moves fail closed; only the owner's exit works. This is intentional (the MM can't buy into a run). A curator who wants liquidity in that regime must change the mandate (new pool). |
| E2 | **bps ≈ ticks.** All bps thresholds are applied as tick deltas (1.0001^1 ≈ 1 bp). The error is < 0.5% of the threshold for the values used. |
| E3 | **Slow drag.** A drag slower than the EMA can follow (about 1 tick per 2 minutes with tau = 600 s) eventually passes the price checks. Containment still forces the active range to cover NAV, and the attacker pays for every tick without arbitrage (`test_DragWithCoverage` prints cost per bps). |
| E4 | **NAV growth cap** is `capPerDay · min(elapsed, 1 day)` per update, so after a long gap without updates the oracle lags a fast NAV increase until it catches up (≤ capPerDay per day). A falling NAV is accepted immediately. |
| E5 | **$ blocked** comes from a SHADOW twin pool that gets the **same scripted flow** as the ENFORCE pool. It's real token deltas, but under a constructed scenario. In production, SHADOW is a calibration/onboarding mode, not a funded twin. |
| E6 | **Trust assumption:** `OWNER_EXIT` is honoured on remove only because the admitted vault code (timelocked codehash) sets it exclusively in `withdraw`/`migrateTo`. See `docs/lp-interface.md`. |
| E7 | Gas numbers in the README are measured inside single-tx forge tests, so the "first swap in block" number includes cold-storage costs. |
