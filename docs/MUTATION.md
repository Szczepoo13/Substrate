# Mutation testing

Targeted mutants: each breaks one safety rule in the contracts. Run: `python3 tools/mutation/mutate.py`.
Test command: `forge test` without fork suites (invariants at 48 runs x 40 depth, fuzz 64 runs).

**Score: 37/47 killed.**

| Mutant | File | Result | Detail |
|---|---|---|---|
| hook: drop OUT_OF_BAND | `src/SubstrateMandateHook.sol` | SURVIVED | 0 failing, 13s |
| hook: drop ORACLE_STALE | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 12s; e.g. [FAIL: ActiveSet != expected PolicyViolationRejected] test_RejectOracleStale() (gas: 407665) |
| hook: drop EXEC_DEVIATION | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 12s; e.g. [FAIL: ActiveSet != expected PolicyViolationRejected] test_RejectExecDeviation() (gas: 572143) |
| hook: drop INTRA_BLOCK | `src/SubstrateMandateHook.sol` | KILLED | 6 failing, 12s; e.g. [FAIL: ActiveSet != expected PolicyViolationRejected] test_OrientationBothOrders_Pool() (gas: 568853) |
| hook: prevClose = tick always | `src/SubstrateMandateHook.sol` | SURVIVED | 0 failing, 12s |
| hook: containment lower only | `src/SubstrateMandateHook.sol` | KILLED | 4 failing, 13s; e.g. [FAIL: ActiveSet != expected PolicyViolationRejected] test_OneSidedRejected() (gas: 676011) |
| hook: containment ignores NAV | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 12s; e.g. [FAIL: ActiveSet != expected PolicyViolationRejected] test_DragWithCoverage() (gas: 1812075) |
| hook: drop WIDTH | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 12s; e.g. [FAIL: ModifyLiquidity != expected PolicyViolationRejected] test_RejectWidth() (gas: 365157) |
| hook: drop RANGE_STACKED (active) | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 12s; e.g. [FAIL: next call did not revert as expected] test_NoStackedRanges() (gas: 727376) |
| hook: drop COOLDOWN | `src/SubstrateMandateHook.sol` | KILLED | 4 failing, 12s; e.g. [FAIL: ActiveSet != expected PolicyViolationRejected] test_CooldownResetOnRotation() (gas: 741089) |
| hook: cooldown exempts every REBASE | `src/SubstrateMandateHook.sol` | SURVIVED | 0 failing, 13s |
| hook: ratio without r | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 12s; e.g. [FAIL: ActiveSet != expected PolicyViolationRejected] test_RatioUsesPostDelta() (gas: 415072) |
| hook: drop CAP | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 11s; e.g. [FAIL] test_RejectCap() (gas: 8707387) |
| hook: ratio on PRE-op liquidity | `src/SubstrateMandateHook.sol` | KILLED | 4 failing, 11s; e.g. [FAIL: ActiveSet != expected PolicyViolationRejected] test_RatioUsesPostDelta() (gas: 411616) |
| hook: base coverage dropped | `src/SubstrateMandateHook.sol` | SURVIVED | 0 failing, 12s |
| hook: base add without REBASE | `src/SubstrateMandateHook.sol` | SURVIVED | 0 failing, 12s |
| hook: add skips admission | `src/SubstrateMandateHook.sol` | SURVIVED | 0 failing, 14s |
| hook: add skips BadSalt | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 12s; e.g. [FAIL: next call did not revert as expected] test_BadSaltRejected() (gas: 407050) |
| hook: OWNER_EXIT allowed on add | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 12s; e.g. [FAIL: Error != expected error: WrappedError(0xe00000000c0ffeE0000000000000000000002A80, 0x259982e5, 0xa261edc |
| hook: owner exit is checked | `src/SubstrateMandateHook.sol` | KILLED | 10 failing, 12s; e.g. [FAIL: WrappedError(0xe00000000c0ffeE0000000000000000000002A80, 0x21d0ee70, 0xa261edce000000000000000000000000 |
| hook: ENFORCE never reverts | `src/SubstrateMandateHook.sol` | KILLED | 34 failing, 12s; e.g. [FAIL: ActiveSet != expected PolicyViolationRejected] test_OrientationBothOrders_Pool() (gas: 549822) |
| hook: no implementation timelock | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 13s; e.g. [FAIL: still timelocked] test_TimelockedImplementation() (gas: 38513) |
| hook: no curator approval | `src/SubstrateMandateHook.sol` | SURVIVED | 0 failing, 13s |
| hook: memory written on every swap | `src/SubstrateMandateHook.sol` | SURVIVED | 0 failing, 13s |
| hook: active remove skips price checks | `src/SubstrateMandateHook.sol` | SURVIVED | 0 failing, 12s |
| ema: no drag clamp | `src/libraries/LocalEma.sol` | KILLED | 2 failing, 13s; e.g. [FAIL: assertion failed: 84215045019 != 505290270] test_DragClampLimitsInput() (gas: 5451) |
| ema: no NAV anchor | `src/libraries/LocalEma.sol` | KILLED | 2 failing, 12s; e.g. [FAIL: input clamped to bandHi = 30, halfway: 1288490188500 != 64424509440] test_AnchorClampsToBand() (gas: 57 |
| ema: tau ignored | `src/libraries/LocalEma.sol` | KILLED | 8 failing, 13s; e.g. [FAIL: input clamped to bandHi = 30, halfway: 128634627833 != 64424509440] test_AnchorClampsToBand() (gas: 614 |
| mandatelib: band sides swapped | `src/libraries/MandateLib.sol` | KILLED | 6 failing, 14s; e.g. [FAIL: premium side below (yield c1): 30 != 10] test_OrientationBothOrders() (gas: 14139) |
| oracle: no growth cap | `src/NavOracle.sol` | KILLED | 2 failing, 14s; e.g. [FAIL: NavCheckpoint param mismatch at rate: expected=1257814374999999998 [1.257e18], got=1320374999999999999  |
| oracle: cap per call, not elapsed | `src/NavOracle.sol` | KILLED | 2 failing, 12s; e.g. [FAIL: NavCheckpoint param mismatch at rate: expected=1257814374999999998 [1.257e18], got=1258757499999999998  |
| vault: owner exit marked REBALANCE | `src/MandateVault.sol` | KILLED | 10 failing, 11s; e.g. [FAIL: WrappedError(0xe00000000c0ffeE0000000000000000000002A80, 0x21d0ee70, 0xc9d2a27c, 0xa9e35b2f)] test_Owne |
| vault: unknown errors swallowed | `src/MandateVault.sol` | KILLED | 4 failing, 13s; e.g. [FAIL: next call did not revert as expected] test_TimelockedImplementation() (gas: 213416) |
| vault: decode ignores target | `src/MandateVault.sol` | KILLED | 2 failing, 12s; e.g. [FAIL: other target] test_UnknownErrorRethrown() (gas: 192783) |
| vault: migrate ignores allocator | `src/MandateVault.sol` | KILLED | 2 failing, 12s; e.g. [FAIL: next call did not revert as expected] test_MigrationNotBlockable() (gas: 1126243) |
| vault: migrate to non-vault | `src/MandateVault.sol` | SURVIVED | 0 failing, 12s |
| vault: public rebase anywhere | `src/MandateVault.sol` | KILLED | 2 failing, 12s; e.g. [FAIL: next call did not revert as expected] test_PublicRebaseOnlyNearNav() (gas: 541394) |
| vault: public rebase always | `src/MandateVault.sol` | KILLED | 2 failing, 11s; e.g. [FAIL: next call did not revert as expected] test_PublicRebaseOnlyNearNav() (gas: 347993) |
| vault: withdraw sends all idle | `src/MandateVault.sol` | KILLED | 2 failing, 12s; e.g. [FAIL: assertion failed: 307692307692307692307692 !~= 249999999999999999999999 (max delta: 0.0001000000000000% |
| vault: no deadline | `src/MandateVault.sol` | KILLED | 2 failing, 12s; e.g. [FAIL: next call did not revert as expected] test_VaultDeadlineAndSlippageAreHardReverts() (gas: 412849) |
| vault: no slippage guard | `src/MandateVault.sol` | KILLED | 2 failing, 12s; e.g. [FAIL: next call did not revert as expected] test_VaultDeadlineAndSlippageAreHardReverts() (gas: 496983) |
| vault: setActive open to anyone | `src/MandateVault.sol` | KILLED | 2 failing, 12s; e.g. [FAIL: next call did not revert as expected] test_OnlyRoles() (gas: 406390) |
| vault: rebase active not ratio-capped | `src/MandateVault.sol` | KILLED | 2 failing, 12s; e.g. [FAIL: PolicyViolationRejected != expected BaseRebased] test_RebaseWithExistingActive() (gas: 954639) |
| vault: base takes all idle | `src/MandateVault.sol` | KILLED | 18 failing, 11s; e.g. [FAIL: ERC20InsufficientBalance(0xffD4505B3452Dc22f8473616d50503bA9E1710Ac, 1, 32879458625682480255668 [3.287e |
| vault: no cooldown reset on rotation | `src/MandateVault.sol` | KILLED | 2 failing, 11s; e.g. [FAIL: AllocatorRotated != expected CooldownReset] test_CooldownResetOnRotation() (gas: 809868) |
| factory: vault not registered | `src/PoolFactory.sol` | KILLED | 10 failing, 7s; e.g. [FAIL: WrappedError(0xe00000000c0ffeE0000000000000000000002A80, 0x259982e5, 0xc9d2a27c, 0xa9e35b2f)] setUp() ( |
| factory: orientation flipped | `src/PoolFactory.sol` | KILLED | 10 failing, 8s; e.g. [FAIL: CurrenciesOutOfOrderOrEqual(0xF00000000000000000000000000000000000DA7E, 0x10000000000000000000000000000 |
