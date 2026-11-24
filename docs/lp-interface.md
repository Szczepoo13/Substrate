# LP interface: how vaults talk to the Mandate Hook

## Roles

| Role | Who | Can |
|---|---|---|
| Factory owner | deployer / DAO | allowlist curators and tokens, wire hooks + vault implementation once |
| Hook owner | deployer / DAO | `queueImplementation(codehash)` (active after **7 days**), `removeImplementation` (immediate) |
| Curator | token project | `createMandatePool`, `setVaultApproval(poolId, vault, bool)` (revocable at any time) |
| Owner | holder of the inventory | `deposit`, `withdraw(bps)`, `migrateTo`, `setAllocator`, `rebaseBase` |
| Allocator | MM, bot, AI agent | `setActive(Plan)`, `rebaseBase` |
| Anyone | e.g. Reactive `RebaseTrigger` | `rebaseBase` only if `needsRebase()` and `|tick − navTick| ≤ maxPublicRebaseNavBps` |

## Admission (checked on every non-exit, non-poke liquidity call, in BOTH modes)

`admitted(vault) = factory.isVault(vault) && implActiveAt[vault.codehash] != 0 && now >= implActiveAt[...] && approved[poolId][vault]`

**Open pools** (`createOpenMandatePool`, KNOWN_LIMITATIONS C21). A sender that is not a factory vault (`!factory.isVault(sender)`) adds and removes liquidity with no checks and no record, as on any v4 pool. A factory vault is never treated that way: one that isn't admitted (revoked, never approved, code removed) is refused with `NotAdmitted` in open and closed pools alike. In a closed pool (`createMandatePool`) every sender must be admitted.

`sender` in the liquidity hooks is whoever called `modifyLiquidity`, i.e. the vault itself.

## Positions

Each vault holds at most two positions directly in PoolManager:

| Salt | Position | Range rule |
|---|---|---|
| `0` | BASE | ⊇ band ± `baseDriftTicks`; only via `REBASE` |
| `1` | ACTIVE | contains `min/max(tick, EMA, NAV) ± activeMarginTicks`, width in `[minActiveWidth, maxActiveWidth]`, no stacking, `activeCooldown` between range changes |

Any other salt → `BadSalt`.

## hookData

`abi.encode(uint256(action))`, exactly 32 bytes, with `Action { REBALANCE = 0, OWNER_EXIT = 1, REBASE = 2 }`. Anything else is `BAD_ACTION`.

| Call | Action | Hook behaviour |
|---|---|---|
| remove, `OWNER_EXIT` | 1 | returns immediately: no oracle read, no checks (I2) |
| remove, delta 0 (poke / fee collect) | any | returns immediately |
| add, `OWNER_EXIT` | 1 | `HookRejected(BAD_ACTION)` in both modes (I6) |
| add/remove ACTIVE | 0 or 2 | price checks (+ containment, width, stacking, cooldown on add) + ratio/cap |
| add BASE | 2 | price checks + coverage + base stacking + ratio/cap |
| remove BASE | 2 | post-op ratio |

**Trust assumption.** `OWNER_EXIT` is honoured only because admitted code (a timelocked implementation codehash) sets it **only** in `withdraw` and `migrateTo`. A new vault implementation must keep that property before its codehash is queued.

## Price checks (`priceChecks`)

1. oracle fresh: `now − lastUpdate ≤ maxOracleAge` → else `ORACLE_STALE`
2. `bandLo ≤ tick < bandHi` → else `OUT_OF_BAND`
3. `|prevCloseEff − EMA| ≤ maxExecDeviationBps` (Q32.32) → else `EXEC_DEVIATION`
4. `|tick − prevCloseEff| ≤ maxIntraBlockBps` → else `INTRA_BLOCK`

`prevCloseEff` = the tick at the first swap of the current block, or the current tick if nothing has swapped in this block yet. The EMA is a lazy view: exactly what `beforeSwap` would write on the next first-in-block swap.

## Ratio and cap (post-operation)

`activeValue' · r ≤ baseValue'` and `baseValue' + activeValue' ≤ maxLpValue`, valued in token1 at the EMA price. The `before*Liquidity` hooks see the state before the change, so the modified position uses `liquidity ± liquidityDelta`.

## Errors

Hook reverts reach the vault wrapped by PoolManager:

```
WrappedError(address target = hook, bytes4 selector = beforeAddLiquidity|beforeRemoveLiquidity,
             bytes reason = HookRejected(uint8 reason, int24 tick, int24 prevClose, int24 ema,
                                         int24 navTick, int24 bandLo, int24 bandHi),
             bytes details = HookCallFailed)
```

`MandateVault.decodeRejection(bytes, hook)` decodes it. A `HookRejected` becomes a **soft reject**: the vault emits `PolicyViolationRejected(...)` and the transaction succeeds. Everything else (`NotAdmitted`, `BadSalt`, vault errors such as `DeadlineExpired`/`TickSlippage`, ERC20 errors) reverts.

## Reason codes

`0 ORACLE_STALE, 1 OUT_OF_BAND, 2 EXEC_DEVIATION, 3 INTRA_BLOCK, 4 NOT_CONTAINED, 5 WIDTH, 6 COOLDOWN, 7 RATIO, 8 CAP, 9 RANGE_STACKED, 10 BASE_COVERAGE, 11 BAD_ACTION`

## Events used by the off-chain record (KPIs)

- Hook: `HookVerdict(poolId, vault, approved, reason, tick, prevClose, ema, navTick)` (SHADOW failures and all approvals), `PoolRegistered`, `VaultApproval`
- Vault: `ActiveSet`, `BaseRebased`, `PolicyViolationRejected`, `Deposited`, `Withdrawn`, `Migrated`, `AllocatorRotated`
- Factory: `MandatePoolCreated`, `VaultCreated`
- Oracle: `NavCheckpoint(rate, capped)`
- PoolManager: `Swap`, `ModifyLiquidity`
