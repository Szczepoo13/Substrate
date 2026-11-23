# Mutation testing

Targeted mutants: each breaks one safety rule in the contracts. Run: `python3 tools/mutation/mutate.py`.
Test command: `forge test` without fork suites (invariants at 48 runs x 40 depth, fuzz 64 runs).

**Score: 81/81 killed.**

| Mutant | File | Result | Detail |
|---|---|---|---|
| feed: answer <= 0 accepted | `src/FeedNavOracle.sol` | KILLED | 2 failing, 7s; e.g. [FAIL: log mismatch at param 0: expected=0x0000000000000000000000000000000000000000000000000000000000000002, g |
| feed: future round accepted | `src/FeedNavOracle.sol` | KILLED | 2 failing, 7s; e.g. [FAIL: a future round is ignored: 2000000000000000000 != 1000000000000000000] test_UpdateNeverRevertsOnAWeirdF |
| feed: older round accepted | `src/FeedNavOracle.sol` | KILLED | 2 failing, 7s; e.g. [FAIL: an older round is ignored: 2000000000000000000 != 1000000000000000000] test_UpdateNeverRevertsOnAWeirdF |
| feed: overflow unchecked | `src/FeedNavOracle.sol` | KILLED | 2 failing, 8s; e.g. [FAIL: panic: arithmetic underflow or overflow (0x11)] test_UpdateNeverRevertsOnAWeirdFeed() (gas: 819444) |
| feed: range unchecked | `src/FeedNavOracle.sol` | KILLED | 2 failing, 7s; e.g. [FAIL: NavCheckpoint != expected log] test_UnusableAnswersAreIgnoredNeverStored() (gas: 855625) |
| feed: base move dropped | `src/FeedNavOracle.sol` | KILLED | 2 failing, 7s; e.g. [FAIL: the new base is stored: 1148850000000000000 != 1149049800000000000] test_BaseMovesBetweenFeedRounds() ( |
| feed: fresh as the newer factor | `src/FeedNavOracle.sol` | KILLED | 10 failing, 7s; e.g. [FAIL: still as fresh as the older factor (the feed): 608402 != 604802] test_BaseMovesBetweenFeedRounds() (gas |
| feed: no growth cap | `src/FeedNavOracle.sol` | KILLED | 2 failing, 7s; e.g. [FAIL: a 5% jump is let in at 0.1% a day: 1050000000000000000 != 1001000000000000000] test_OptionalGrowthCap() |
| feed: base ignored | `src/FeedNavOracle.sol` | KILLED | 4 failing, 7s; e.g. [FAIL: the new base is stored: 999000000000000000 != 1149049800000000000] test_BaseMovesBetweenFeedRounds() (g |
| redstone shim: no value guard | `src/RedStoneAdapterFeed.sol` | KILLED | 2 failing, 7s; e.g. [FAIL: next call did not revert as expected] test_RedStoneAdapterById() (gas: 966346) |
| redstone shim: data time (ms) as round time | `src/RedStoneAdapterFeed.sol` | KILLED | 2 failing, 7s; e.g. [FAIL: the block time of the adapter's last update: 604502000 != 604502] test_RedStoneAdapterById() (gas: 3468 |
| hook: drop OUT_OF_BAND | `src/SubstrateMandateHook.sol` | KILLED | 8 failing, 21s; e.g. [FAIL: assertion failed: 2 != 1] test_RebaseRejectionTaggedRebase() (gas: 625042) |
| hook: drop ORACLE_STALE | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 21s; e.g. [FAIL: expected PolicyViolationRejected] test_RejectOracleStale() (gas: 428595) |
| hook: drop EXEC_DEVIATION | `src/SubstrateMandateHook.sol` | KILLED | 8 failing, 22s; e.g. [FAIL: only a push within tolerance passes: 18 > 5] test_SeedsFastAttacksNeverPay() (gas: 6957521) |
| hook: drop INTRA_BLOCK | `src/SubstrateMandateHook.sol` | KILLED | 14 failing, 21s; e.g. [FAIL: expected PolicyViolationRejected] test_OrientationBothOrders_Pool() (gas: 589733) |
| hook: prevClose = tick always | `src/SubstrateMandateHook.sol` | KILLED | 12 failing, 21s; e.g. [FAIL: rejection reason: 2 != 3] test_OrientationBothOrders_Pool() (gas: 567269) |
| hook: containment lower only | `src/SubstrateMandateHook.sol` | KILLED | 6 failing, 22s; e.g. [FAIL: expected PolicyViolationRejected] test_OneSidedRejected() (gas: 713364) |
| hook: containment ignores NAV | `src/SubstrateMandateHook.sol` | KILLED | 8 failing, 23s; e.g. [FAIL: assertion failed] test_Preset_ChaseThePrice() (gas: 4518512) |
| hook: drop WIDTH | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 21s; e.g. [FAIL: ERC20InsufficientBalance(0xffD4505B3452Dc22f8473616d50503bA9E1710Ac, 76923076923076923076924 [7.692e22] |
| hook: drop RANGE_STACKED (active) | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 20s; e.g. [FAIL: next call did not revert as expected] test_NoStackedRanges() (gas: 727472) |
| hook: drop COOLDOWN | `src/SubstrateMandateHook.sol` | KILLED | 10 failing, 21s; e.g. [FAIL: assertion failed: 255 != 6] test_CooldownAppliesToRebaseWithNewRange() (gas: 770631) |
| hook: cooldown exempts every REBASE | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 22s; e.g. [FAIL: assertion failed: 255 != 6] test_CooldownAppliesToRebaseWithNewRange() (gas: 771154) |
| hook: ratio without r | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 22s; e.g. [FAIL: expected PolicyViolationRejected] test_RatioUsesPostDelta() (gas: 435921) |
| hook: drop CAP | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 21s; e.g. [FAIL] test_RejectCap() (gas: 8766440) |
| hook: ratio on PRE-op liquidity | `src/SubstrateMandateHook.sol` | KILLED | 4 failing, 21s; e.g. [FAIL: expected PolicyViolationRejected] test_RatioUsesPostDelta() (gas: 432465) |
| hook: base coverage dropped | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 21s; e.g. [FAIL: 1 tick short on the low side: 255 != 10] test_BaseCoverageRequired() (gas: 326584) |
| hook: base add without REBASE | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 23s; e.g. [FAIL: assertion failed: 255 != 11] test_BaseAddNeedsRebaseAction() (gas: 303989) |
| hook: add skips admission | `src/SubstrateMandateHook.sol` | KILLED | 6 failing, 22s; e.g. [FAIL: next call did not revert as expected] test_RevokedVaultCannotMove() (gas: 421247) |
| hook: add skips BadSalt | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 22s; e.g. [FAIL: next call did not revert as expected] test_BadSaltRejected() (gas: 407149) |
| hook: OWNER_EXIT allowed on add | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 22s; e.g. [FAIL: Error != expected error: WrappedError(0xe00000000c0ffeE0000000000000000000002A80, 0x259982e5, 0xa261edc |
| hook: owner exit is checked | `src/SubstrateMandateHook.sol` | KILLED | 16 failing, 21s; e.g. [FAIL: WrappedError(0xe00000000c0ffeE0000000000000000000002A80, 0x21d0ee70, 0xa261edce000000000000000000000000 |
| hook: ENFORCE never reverts | `src/SubstrateMandateHook.sol` | KILLED | 78 failing, 33s; e.g. [FAIL] test_BaseStackRejected() (gas: 456265) |
| hook: no implementation timelock | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 26s; e.g. [FAIL: still timelocked] test_TimelockedImplementation() (gas: 38513) |
| hook: no curator approval | `src/SubstrateMandateHook.sol` | KILLED | 4 failing, 27s; e.g. [FAIL: assertion failed] test_RevokedVaultCannotMove() (gas: 37085) |
| hook: memory written on every swap | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 23s; e.g. [FAIL: prevClose stays the tick before the FIRST swap of the block: -2286 != -2292] test_SecondSwapKeepsBlockO |
| hook: active remove skips price checks | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 21s; e.g. [FAIL: expected PolicyViolationRejected] test_ActiveRemoveNeedsPriceChecks() (gas: 784634) |
| ema: no drag clamp | `src/libraries/LocalEma.sol` | KILLED | 2 failing, 23s; e.g. [FAIL: assertion failed: 84215045019 != 505290270] test_DragClampLimitsInput() (gas: 5451) |
| ema: no NAV anchor | `src/libraries/LocalEma.sol` | KILLED | 2 failing, 25s; e.g. [FAIL: input clamped to bandHi = 30, halfway: 1288490188500 != 64424509440] test_AnchorClampsToBand() (gas: 57 |
| ema: tau ignored | `src/libraries/LocalEma.sol` | KILLED | 12 failing, 23s; e.g. [FAIL: input clamped to bandHi = 30, halfway: 128634627833 != 64424509440] test_AnchorClampsToBand() (gas: 614 |
| mandatelib: band sides swapped | `src/libraries/MandateLib.sol` | KILLED | 26 failing, 23s; e.g. [FAIL: premium side below (yield c1): 30 != 10] test_OrientationBothOrders() (gas: 14139) |
| oracle: no growth cap | `src/NavOracle.sol` | KILLED | 4 failing, 23s; e.g. [FAIL: but climbs back only at the daily cap: 1257499999999999999 >= 1257499999999999999] test_R8_FallingNavSt |
| oracle: cap per call, not elapsed | `src/NavOracle.sol` | KILLED | 4 failing, 22s; e.g. [FAIL: assertion failed: 1257498742499999998 != 1256294843437499998] test_R8_FallingNavStoredAsIsRecoversAtThe |
| vault: owner exit marked REBALANCE | `src/MandateVault.sol` | KILLED | 16 failing, 23s; e.g. [FAIL: WrappedError(0xe00000000c0ffeE0000000000000000000002A80, 0x21d0ee70, 0xa261edce000000000000000000000000 |
| vault: unknown errors swallowed | `src/MandateVault.sol` | KILLED | 8 failing, 22s; e.g. [FAIL: next call did not revert as expected] test_RevokedVaultCannotMove() (gas: 278872) |
| vault: same allocator resets cooldown | `src/MandateVault.sol` | KILLED | 2 failing, 21s; e.g. [FAIL: no-op rotation must not be logged] test_SameAllocatorDoesNotResetCooldown() (gas: 433380) |
| hook: cooldown reset not rate-limited | `src/SubstrateMandateHook.sol` | KILLED | 2 failing, 23s; e.g. [FAIL: CooldownReset != expected CooldownResetFailed] test_RotationResetIsRateLimited() (gas: 801628) |
| vault: rebase rejection tagged REBALANCE | `src/MandateVault.sol` | KILLED | 2 failing, 22s; e.g. [FAIL: rebase rejections are tagged REBASE: 0 != 2] test_RebaseRejectionTaggedRebase() (gas: 625160) |
| vault: decode ignores target | `src/MandateVault.sol` | KILLED | 2 failing, 21s; e.g. [FAIL: other target] test_UnknownErrorRethrown() (gas: 192818) |
| vault: migrate ignores allocator | `src/MandateVault.sol` | KILLED | 2 failing, 20s; e.g. [FAIL: next call did not revert as expected] test_MigrationNotBlockable() (gas: 1128435) |
| vault: migrate to non-vault | `src/MandateVault.sol` | KILLED | 2 failing, 21s; e.g. [FAIL: next call did not revert as expected] test_MigrateToNonVaultRejected() (gas: 471703) |
| vault: public rebase anywhere | `src/MandateVault.sol` | KILLED | 2 failing, 20s; e.g. [FAIL: next call did not revert as expected] test_PublicRebaseOnlyNearNav() (gas: 541547) |
| vault: public rebase always | `src/MandateVault.sol` | KILLED | 2 failing, 20s; e.g. [FAIL: next call did not revert as expected] test_PublicRebaseOnlyNearNav() (gas: 348044) |
| vault: withdraw sends all idle | `src/MandateVault.sol` | KILLED | 2 failing, 22s; e.g. [FAIL: assertion failed: 307692307692307692307692 !~= 249999999999999999999999 (max delta: 0.0001000000000000% |
| vault: no deadline | `src/MandateVault.sol` | KILLED | 2 failing, 23s; e.g. [FAIL: next call did not revert as expected] test_VaultDeadlineAndSlippageAreHardReverts() (gas: 412897) |
| vault: no slippage guard | `src/MandateVault.sol` | KILLED | 2 failing, 21s; e.g. [FAIL: next call did not revert as expected] test_VaultDeadlineAndSlippageAreHardReverts() (gas: 497031) |
| vault: setActive open to anyone | `src/MandateVault.sol` | KILLED | 2 failing, 23s; e.g. [FAIL: next call did not revert as expected] test_OnlyRoles() (gas: 406438) |
| vault: rebase active not ratio-capped | `src/MandateVault.sol` | KILLED | 2 failing, 21s; e.g. [FAIL: PolicyViolationRejected != expected BaseRebased] test_RebaseWithExistingActive() (gas: 957597) |
| vault: base takes all idle | `src/MandateVault.sol` | KILLED | 56 failing, 21s; e.g. [FAIL: ERC20InsufficientBalance(0xffD4505B3452Dc22f8473616d50503bA9E1710Ac, 1, 60928048778240381995915 [6.092e |
| vault: no cooldown reset on rotation | `src/MandateVault.sol` | KILLED | 4 failing, 22s; e.g. [FAIL: AllocatorRotated != expected CooldownResetFailed] test_RotationResetIsRateLimited() (gas: 820397) |
| factory: vault not registered | `src/PoolFactory.sol` | KILLED | 36 failing, 16s; e.g. [FAIL: WrappedError(0xe00000000c0ffeE0000000000000000000002A80, 0x259982e5, 0xc9d2a27c, 0xa9e35b2f)] setUp() ( |
| factory: orientation flipped | `src/PoolFactory.sol` | KILLED | 36 failing, 18s; e.g. [FAIL: CurrenciesOutOfOrderOrEqual(0x9D39A5DE30e57443BfF2A8307A4256c8797A3497, 0x4c9EDD5852cd905f086C759E8383e |
| reactive: react() open to anyone | `src/reactive/SubstrateReactive.sol` | KILLED | 2 failing, 20s; e.g. [FAIL: next call did not revert as expected] test_ReactOnlyFromSystem() (gas: 23245) |
| reactive: NavPosted from any contract | `src/reactive/SubstrateReactive.sol` | KILLED | 2 failing, 8s; e.g. [FAIL: assertion failed: 1 != 0] test_ReactRelaysNav() (gas: 66436) |
| reactive: swaps of any pool | `src/reactive/SubstrateReactive.sol` | KILLED | 2 failing, 8s; e.g. [FAIL: assertion failed: 1 != 0] test_ReactTriggersOnlyNearNavAndDebounces() (gas: 131073) |
| reactive: subscribes to every pool | `src/reactive/SubstrateReactive.sol` | KILLED | 2 failing, 8s; e.g. [FAIL: only this pool's swaps: 75252825407537882320072764775003078858136410358653934749800413598252374627245 ! |
| reactive: no near-NAV filter | `src/reactive/SubstrateReactive.sol` | KILLED | 2 failing, 8s; e.g. [FAIL: a swap 20 bps from NAV triggers nothing: 1 != 0] test_ReactTriggersOnlyNearNavAndDebounces() (gas: 6020 |
| reactive: no debounce | `src/reactive/SubstrateReactive.sol` | KILLED | 2 failing, 8s; e.g. [FAIL: assertion failed: 3 != 2] test_ReactTriggersOnlyNearNavAndDebounces() (gas: 112106) |
| reactive: tracks the raw rate | `src/reactive/SubstrateReactive.sol` | KILLED | 2 failing, 8s; e.g. [FAIL: capped at +0.1% for one day: 1295224999999999998 != 1258757499999999998] test_ReactTracksCappedRate() ( |
| reactive: callback to the origin chain | `src/reactive/SubstrateReactive.sol` | KILLED | 2 failing, 8s; e.g. [FAIL: destination chain: 11155111 != 1301] test_ReactRelaysNav() (gas: 41849) |
| reactive oracle: any caller, not the proxy | `src/reactive/ReactiveNavOracle.sol` | KILLED | 2 failing, 8s; e.g. [FAIL: next call did not revert as expected] test_ReactiveReceiverAuth() (gas: 21096) |
| reactive oracle: any reactive contract | `src/reactive/ReactiveNavOracle.sol` | KILLED | 2 failing, 7s; e.g. [FAIL: next call did not revert as expected] test_ReactiveReceiverAuth() (gas: 23505) |
| reactive oracle: no growth cap | `src/reactive/ReactiveNavOracle.sol` | KILLED | 4 failing, 8s; e.g. [FAIL: RVM and oracle agree: 1295224999999999998 != 1258757499999999998] test_ReactTracksCappedRate() (gas: 55 |
| reactive oracle: old checkpoints accepted | `src/reactive/ReactiveNavOracle.sol` | KILLED | 2 failing, 9s; e.g. [FAIL: panic: arithmetic underflow or overflow (0x11)] test_ReactiveReceiverAuth() (gas: 47683) |
| reactive oracle: trusts a future clock | `src/reactive/ReactiveNavOracle.sol` | KILLED | 2 failing, 8s; e.g. [FAIL: assertion failed: 734403 != 648003] test_ReactiveReceiverAuth() (gas: 57147) |
| reactive trigger: any caller, not the proxy | `src/reactive/RebaseTrigger.sol` | KILLED | 2 failing, 8s; e.g. [FAIL: next call did not revert as expected] test_ReactiveReceiverAuth() (gas: 79971) |
| reactive trigger: any reactive contract | `src/reactive/RebaseTrigger.sol` | KILLED | 2 failing, 8s; e.g. [FAIL: next call did not revert as expected] test_ReactiveReceiverAuth() (gas: 82427) |
| reactive trigger: non-vaults accepted | `src/reactive/RebaseTrigger.sol` | KILLED | 4 failing, 10s; e.g. [FAIL: EvmError: Revert] test_TriggerIgnoresNonVaults() (gas: 18134) |
| reactive: relays posts the oracle ignores | `src/reactive/SubstrateReactive.sol` | KILLED | 4 failing, 10s; e.g. [FAIL: no paid callback for a post the oracle ignores: 4 != 0] test_ReactIgnoresPostsTheOracleWouldIgnore() (g |
| reactive: coverDebt pays nothing | `src/reactive/SubstrateReactive.sol` | KILLED | 2 failing, 8s; e.g. [FAIL: paid the provider: 0 != 100000000000000000] test_CoverDebtPaysTheProvider() (gas: 429459) |
| reactive oracle: coverDebt pays nothing | `src/reactive/ReactiveNavOracle.sol` | KILLED | 2 failing, 7s; e.g. [FAIL: paid the provider: 0 != 100000000000000000] test_CoverDebtPaysTheProvider() (gas: 464233) |
| reactive trigger: coverDebt pays nothing | `src/reactive/RebaseTrigger.sol` | KILLED | 2 failing, 7s; e.g. [FAIL: paid the provider: 0 != 100000000000000000] test_CoverDebtPaysTheProvider() (gas: 499012) |
