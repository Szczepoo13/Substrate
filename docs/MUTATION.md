# Mutation testing

Targeted mutants: each breaks one safety rule in the contracts. Run: `python3 tools/mutation/mutate.py`.
Test command: `forge test` without fork suites (invariants at 48 runs x 40 depth, fuzz 64 runs).

**Score: 50/50 killed.**

| Mutant | File | Result | Detail |
|---|---|---|---|
| hook: drop OUT_OF_BAND | `src/SubstrateMandateHook.sol` | KILLED | 6 failing, 16s; e.g. [FAIL: assertion failed: 2 != 1] test_RebaseRejectionTaggedRebase() (gas: 624991) |
| hook: drop ORACLE_STALE | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 16s; e.g. [FAIL: expected PolicyViolationRejected] test_RejectOracleStale() (gas: 428595) |
| hook: drop EXEC_DEVIATION | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 15s; e.g. [FAIL: expected PolicyViolationRejected] test_RejectExecDeviation() (gas: 592948) |
| hook: drop INTRA_BLOCK | `src/SubstrateMandateHook.sol` | KILLED | 8 failing, 15s; e.g. [FAIL: expected PolicyViolationRejected] test_OrientationBothOrders_Pool() (gas: 589682) |
| hook: prevClose = tick always | `src/SubstrateMandateHook.sol` | KILLED | 8 failing, 16s; e.g. [FAIL: rejection reason: 2 != 3] test_OrientationBothOrders_Pool() (gas: 567218) |
| hook: containment lower only | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 16s; e.g. [FAIL: expected PolicyViolationRejected] test_OneSidedRejected() (gas: 713262) |
| hook: containment ignores NAV | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 15s; e.g. [FAIL: expected PolicyViolationRejected] test_DragWithCoverage() (gas: 1833016) |
| hook: drop WIDTH | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 16s; e.g. [FAIL: ERC20InsufficientBalance(0xffD4505B3452Dc22f8473616d50503bA9E1710Ac, 76923076923076923076924 [7.692e22] |
| hook: drop RANGE_STACKED (active) | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 15s; e.g. [FAIL: next call did not revert as expected] test_NoStackedRanges() (gas: 727370) |
| hook: drop COOLDOWN | `src/SubstrateMandateHook.sol` | KILLED | 10 failing, 16s; e.g. [FAIL: expected PolicyViolationRejected] test_RotationResetIsRateLimited() (gas: 1166941) |
| hook: cooldown exempts every REBASE | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 17s; e.g. [FAIL: assertion failed: 255 != 6] test_CooldownAppliesToRebaseWithNewRange() (gas: 771103) |
| hook: ratio without r | `src/SubstrateMandateHook.sol` | KILLED | 4 failing, 15s; e.g. [FAIL: expected PolicyViolationRejected] test_RatioUsesPostDelta() (gas: 435870) |
| hook: drop CAP | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 15s; e.g. [FAIL] test_RejectCap() (gas: 8750105) |
| hook: ratio on PRE-op liquidity | `src/SubstrateMandateHook.sol` | KILLED | 6 failing, 16s; e.g. [FAIL: expected PolicyViolationRejected] test_RatioUsesPostDelta() (gas: 432414) |
| hook: base coverage dropped | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 16s; e.g. [FAIL: 1 tick short on the low side: 255 != 10] test_BaseCoverageRequired() (gas: 326533) |
| hook: base add without REBASE | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 16s; e.g. [FAIL: assertion failed: 255 != 11] test_BaseAddNeedsRebaseAction() (gas: 303938) |
| hook: add skips admission | `src/SubstrateMandateHook.sol` | KILLED | 6 failing, 16s; e.g. [FAIL: next call did not revert as expected] test_RevokedVaultCannotMove() (gas: 421196) |
| hook: add skips BadSalt | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 17s; e.g. [FAIL: next call did not revert as expected] test_BadSaltRejected() (gas: 407047) |
| hook: OWNER_EXIT allowed on add | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 16s; e.g. [FAIL: Error != expected error: WrappedError(0xe00000000c0ffeE0000000000000000000002A80, 0x259982e5, 0xa261edc |
| hook: owner exit is checked | `src/SubstrateMandateHook.sol` | KILLED | 12 failing, 15s; e.g. [FAIL: WrappedError(0xe00000000c0ffeE0000000000000000000002A80, 0x21d0ee70, 0xa261edce000000000000000000000000 |
| hook: ENFORCE never reverts | `src/SubstrateMandateHook.sol` | KILLED | 52 failing, 16s; e.g. [FAIL: assertion failed] test_RebaseRejectionTaggedRebase() (gas: 522926) |
| hook: no implementation timelock | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 16s; e.g. [FAIL: still timelocked] test_TimelockedImplementation() (gas: 38513) |
| hook: no curator approval | `src/SubstrateMandateHook.sol` | KILLED | 4 failing, 16s; e.g. [FAIL: assertion failed] test_RevokedVaultCannotMove() (gas: 37085) |
| hook: memory written on every swap | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 15s; e.g. [FAIL: prevClose stays the tick before the FIRST swap of the block: -2286 != -2292] test_SecondSwapKeepsBlockO |
| hook: active remove skips price checks | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 17s; e.g. [FAIL: expected PolicyViolationRejected] test_ActiveRemoveNeedsPriceChecks() (gas: 784532) |
| ema: no drag clamp | `src/libraries/LocalEma.sol` | KILLED | 2 failing, 16s; e.g. [FAIL: assertion failed: 84215045019 != 505290270] test_DragClampLimitsInput() (gas: 5451) |
| ema: no NAV anchor | `src/libraries/LocalEma.sol` | KILLED | 2 failing, 17s; e.g. [FAIL: input clamped to bandHi = 30, halfway: 1288490188500 != 64424509440] test_AnchorClampsToBand() (gas: 57 |
| ema: tau ignored | `src/libraries/LocalEma.sol` | KILLED | 8 failing, 16s; e.g. [FAIL: input clamped to bandHi = 30, halfway: 128634627833 != 64424509440] test_AnchorClampsToBand() (gas: 614 |
| mandatelib: band sides swapped | `src/libraries/MandateLib.sol` | KILLED | 8 failing, 16s; e.g. [FAIL: premium side below (yield c1): 30 != 10] test_OrientationBothOrders() (gas: 14139) |
| oracle: no growth cap | `src/NavOracle.sol` | KILLED | 2 failing, 16s; e.g. [FAIL: NavCheckpoint param mismatch at rate: expected=1257814374999999998 [1.257e18], got=1320374999999999999  |
| oracle: cap per call, not elapsed | `src/NavOracle.sol` | KILLED | 2 failing, 15s; e.g. [FAIL: NavCheckpoint param mismatch at rate: expected=1257814374999999998 [1.257e18], got=1258757499999999998  |
| vault: owner exit marked REBALANCE | `src/MandateVault.sol` | KILLED | 12 failing, 15s; e.g. [FAIL: WrappedError(0xe00000000c0ffeE0000000000000000000002A80, 0x21d0ee70, 0xa261edce000000000000000000000000 |
| vault: unknown errors swallowed | `src/MandateVault.sol` | KILLED | 8 failing, 15s; e.g. [FAIL: next call did not revert as expected] test_RevokedVaultCannotMove() (gas: 278821) |
| vault: same allocator resets cooldown | `src/MandateVault.sol` | KILLED | 2 failing, 14s; e.g. [FAIL: expected PolicyViolationRejected] test_SameAllocatorDoesNotResetCooldown() (gas: 810188) |
| hook: cooldown reset not rate-limited | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 16s; e.g. [FAIL: CooldownReset != expected CooldownResetFailed] test_RotationResetIsRateLimited() (gas: 801544) |
| vault: rebase rejection tagged REBALANCE | `src/MandateVault.sol` | KILLED | 2 failing, 16s; e.g. [FAIL: rebase rejections are tagged REBASE: 0 != 2] test_RebaseRejectionTaggedRebase() (gas: 625109) |
| vault: decode ignores target | `src/MandateVault.sol` | KILLED | 2 failing, 15s; e.g. [FAIL: other target] test_UnknownErrorRethrown() (gas: 192818) |
| vault: migrate ignores allocator | `src/MandateVault.sol` | KILLED | 2 failing, 15s; e.g. [FAIL: next call did not revert as expected] test_MigrationNotBlockable() (gas: 1128384) |
| vault: migrate to non-vault | `src/MandateVault.sol` | KILLED | 2 failing, 14s; e.g. [FAIL: next call did not revert as expected] test_MigrateToNonVaultRejected() (gas: 471652) |
| vault: public rebase anywhere | `src/MandateVault.sol` | KILLED | 2 failing, 15s; e.g. [FAIL: next call did not revert as expected] test_PublicRebaseOnlyNearNav() (gas: 541394) |
| vault: public rebase always | `src/MandateVault.sol` | KILLED | 2 failing, 15s; e.g. [FAIL: next call did not revert as expected] test_PublicRebaseOnlyNearNav() (gas: 347993) |
| vault: withdraw sends all idle | `src/MandateVault.sol` | KILLED | 2 failing, 15s; e.g. [FAIL: assertion failed: 307692307692307692307692 !~= 249999999999999999999999 (max delta: 0.0001000000000000% |
| vault: no deadline | `src/MandateVault.sol` | KILLED | 2 failing, 15s; e.g. [FAIL: next call did not revert as expected] test_VaultDeadlineAndSlippageAreHardReverts() (gas: 412846) |
| vault: no slippage guard | `src/MandateVault.sol` | KILLED | 2 failing, 15s; e.g. [FAIL: next call did not revert as expected] test_VaultDeadlineAndSlippageAreHardReverts() (gas: 496980) |
| vault: setActive open to anyone | `src/MandateVault.sol` | KILLED | 2 failing, 15s; e.g. [FAIL: next call did not revert as expected] test_OnlyRoles() (gas: 406387) |
| vault: rebase active not ratio-capped | `src/MandateVault.sol` | KILLED | 2 failing, 15s; e.g. [FAIL: PolicyViolationRejected != expected BaseRebased] test_RebaseWithExistingActive() (gas: 957495) |
| vault: base takes all idle | `src/MandateVault.sol` | KILLED | 28 failing, 15s; e.g. [FAIL: ERC20InsufficientBalance(0xffD4505B3452Dc22f8473616d50503bA9E1710Ac, 1, 60928048778240381995915 [6.092e |
| vault: no cooldown reset on rotation | `src/MandateVault.sol` | KILLED | 4 failing, 15s; e.g. [FAIL: AllocatorRotated != expected CooldownResetFailed] test_RotationResetIsRateLimited() (gas: 820313) |
| factory: vault not registered | `src/PoolFactory.sol` | KILLED | 22 failing, 11s; e.g. [FAIL: WrappedError(0xe00000000c0ffeE0000000000000000000002A80, 0x259982e5, 0xc9d2a27c, 0xa9e35b2f)] setUp() ( |
| factory: orientation flipped | `src/PoolFactory.sol` | KILLED | 22 failing, 11s; e.g. [FAIL: CurrenciesOutOfOrderOrEqual(0x9D39A5DE30e57443BfF2A8307A4256c8797A3497, 0x4c9EDD5852cd905f086C759E8383e |
