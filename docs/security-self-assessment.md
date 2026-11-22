# Security self-assessment

Scope: `contracts/src/**` (SubstrateMandateHook, MandateVault, PoolFactory, NavOracle, libraries, reactive/). Mocks and `test-only/SwapHelper` are out of scope (testnet and test tooling only). Status: **unaudited hackathon code**; this is the self-assessment we'd hand to a reviewer (e.g. a Uniswap Foundation security grant) before any mainnet use. Detailed deviations and design limits: `docs/KNOWN_LIMITATIONS.md`.

## 1. Hook surface

| Item | Assessment |
|---|---|
| Permissions | `beforeInitialize`, `beforeSwap`, `beforeAddLiquidity`, `beforeRemoveLiquidity`. **No delta-returning flags**: the hook never changes swap or liquidity amounts, so it can't take or misroute funds. Address flags are checked by `BaseHook.validateHookAddress`; deploy mines a CREATE2 salt (not `0x91…`). |
| Who can call the hook | Callbacks: only the PoolManager (`BaseHook.onlyPoolManager`). `registerPool`: factory only. `setVaultApproval`: the pool's curator. `queue/removeImplementation`: hook owner. `resetCooldown`: an admitted vault, rate-limited (C15). |
| Pool creation | `beforeInitialize` reverts unless the factory initialises a pool it registered, so nobody can attach this hook to an arbitrary pool. |
| Swaps | `beforeSwap` **never reverts** (invariant I3, fuzzed with oracle failures and huge time gaps): the oracle is read through `try this.bandOf()`, EMA math is int256 with a clamped `dt`. Traders can always trade. |
| Liquidity gating | Only *admitted* vaults may add/remove: factory-made, codehash on a timelocked allowlist (7 days; removal immediate), curator-approved. Admission, salt and `OWNER_EXIT`-on-add are enforced in **both** ENFORCE and SHADOW modes. |
| `before*Liquidity` sees pre-op state | Ratio and cap use post-operation liquidity (`± liquidityDelta`); pokes (delta 0) pass through. |

## 2. Funds and liveness

| Item | Assessment |
|---|---|
| Custody | Positions are held by the vault in PoolManager; idle tokens are ERC20 balances of the vault. Only the owner can move inventory out (`withdraw`, `migrateTo` to a factory vault with the same owner and pair): invariant I1. |
| Owner exit | `withdraw` removes liquidity with `OWNER_EXIT`, which the hook honours **before** any admission or oracle read: works with a pushed price, a stale or reverting oracle, a revoked approval or a frozen allocator (I2, `test_OwnerExitAlways`, `test_OwnerExitWithStaleOracle`, `test_MigrationNotBlockable`). The oracle `update()` before an exit is gas-capped and wrapped. |
| `OWNER_EXIT` abuse | Can never authorise an add (I6). Trust assumption: admitted vault code sets it only in `withdraw` / `migrateTo` (`docs/lp-interface.md`). |
| Depeg liveness | If the market sits outside the NAV band, allocator moves fail closed; only the owner's exit works (E1, intentional). |
| Settlement | The vault settles every currency delta at the end of each `unlock` (`settle`/`take` via OZ `CurrencySettler`); reverts bubble up and roll back the whole unlock. |

## 3. Oracle and manipulation

| Item | Assessment |
|---|---|
| Pool-local price memory | EMA of block closes (Q32.32, tau 600 s) written on the first swap of a block; input clamped against drag (`maxMovePerSecQ`) and anchored to the NAV band. Same-block push → `INTRA_BLOCK`; push in N, move in N+1 → `EXEC_DEVIATION`. Slow drag is possible but costs the attacker every tick and containment keeps NAV covered (E3, `test_DragWithCoverage`). |
| NAV | ERC-4626 `convertToAssets`; growth capped per elapsed time (donations can't move the band, `test_DonationCapped`); out-of-range reads (e.g. 0) are ignored, never stored (C17). Freshness enforced (`maxOracleAge`). |
| Cross-chain NAV (Reactive) | `ReactiveNavOracle.receiveRate` accepts only the Reactive callback proxy **and** callbacks requested by our SubstrateReactive (the proxy injects the requesting contract's address; reactive-lib-omni, C19), applies the same cap, ignores non-increasing timestamps and clamps future ones (C14). The reactive contract tracks the same capped value (C18); its `react()` runs only when the system contract delivers a log. |
| Rounding | Always against the allocator: floor/ceil EMA for containment, Q32.32 comparison for deviation, conservative headroom in the vault's REBASE sizing (C7, C9). |

## 4. Admin and centralisation

| Role | Powers | Can't |
|---|---|---|
| Factory owner | allowlist curators and tokens, one-time wiring | touch vault funds, change a registered mandate |
| Hook owner | queue a vault implementation (7-day timelock), remove one (immediate) | admit code instantly after genesis, move funds |
| Curator | create pools with a mandate, approve/revoke vaults | withdraw anyone's funds; a revocation never blocks the owner's exit |
| Owner | deposit, withdraw, migrate, rotate allocator | bypass the mandate for allocator moves |
| Allocator | `setActive`, `rebaseBase` | withdraw, migrate, change the mandate |

No upgradeability: contracts are immutable; vaults are EIP-1167 clones of a fixed implementation. A mandate can't be changed after registration (a new pool is needed). The `genesisCodehash` constructor argument lists the first implementation without the timelock, before any deposit exists (C13).

## 5. Reentrancy and external calls

- Vault entry points that move funds or liquidity are `nonReentrant`; `unlockCallback` is PoolManager-only; `executeRebalance`/`executeRebase` are self-only (used for `try`-based soft rejects).
- The hook makes no state-changing external calls; its only external call is the view self-call to read the oracle.
- `RebaseTrigger` never reverts after auth; it only calls the vault's public, self-checking `rebaseBase`.

## 6. Griefing and DoS

| Vector | Mitigation |
|---|---|
| Rebalance spam | `activeCooldown` per vault; rotation can add at most one extra move per window (C15). |
| Public rebase | Anyone (incl. Reactive) only when `needsRebase()` and the price is within `maxPublicRebaseNavBps` of NAV; the hook still applies all price checks. |
| Stacked ranges / cap bypass | One active and one base range per vault (`RANGE_STACKED` on both salts, C2); per-vault `maxLpValue`. |
| Oracle failure | Swaps unaffected; allocator moves fail closed; owner exit unaffected. |
| Callback funding | Reactive receivers hold ETH for callbacks; an unfunded receiver just stops receiving (no state corruption). |

## 7. Verification done

- 111 Foundry tests (6 of them invariants): headline (mock infra **and** mainnet fork with real sUSDe/USDe), every reason code, admin paths, decoding, Reactive auth, gas.
- Handler-based invariants I1–I6, 256 runs × 60 calls, attacks included.
- Mutation testing: 70 targeted mutants (hook, vault, oracle, factory, Reactive contracts), **70/70 killed** (`docs/MUTATION.md`).
- Four rounds of code review, findings fixed (cooldown bypass via rotation, zero-NAV brick, RVM/oracle NAV parity, …).
- Live testnet: deployed and source-verified on Sourcify (Unichain Sepolia, Sepolia, Lasna); smoke test on chain.

## 8. Not done / out of scope

- No external audit; no formal verification.
- Economic parameters (band, tau, ratio, cooldown) are demo values for sUSDe/USDe, not calibrated for other assets.
- Mock tokens and `SwapHelper` are test tooling and must not be used in production.
