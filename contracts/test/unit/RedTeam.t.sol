// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {LocalInfra} from "../utils/MandateFixture.sol";
import {RogueLP} from "../utils/RogueLP.sol";
import {IPoolFactory} from "../../src/interfaces/IPoolFactory.sol";
import {SubstrateMandateHook} from "../../src/SubstrateMandateHook.sol";
import {Plan, Snapshot, Action, Salts, Reason} from "../../src/libraries/MandateTypes.sol";
import {MandateVault} from "../../src/MandateVault.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";

/// @notice Paths a pre-submission red team (22.11.2026, items B1-B9 against the spec's pseudocode) asked about that
///         had no test of their own. All pass on the current code. R8 stays a known limitation (docs/KNOWN_LIMITATIONS.md)
///         and is pinned as it behaves today; R2, R3, R9 and R10 were fixed on 24.11 and are tested as fixed.
contract RedTeamTest is LocalInfra {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    RogueLP rogue;

    function setUp() public override {
        super.setUp();
        rogue = new RogueLP(pm);
        _fund(address(rogue), 100_000e18, 100_000e18);
    }

    /// B1: a NAV of 0, 1 or beyond the valid range, or a malformed oracle answer, never blocks a swap: the band read
    ///     fails or is ignored and the price memory still takes its step (invariant I3 at the edges).
    function test_SwapNeverBlockedAtExtremeRates() public {
        uint256[4] memory rates = [uint256(0), 1, 1e27 + 1, type(uint256).max];
        for (uint256 i; i < rates.length; ++i) {
            _nextBlock();
            vm.mockCall(address(oracle), abi.encodeWithSignature("rate()"), abi.encode(rates[i]));
            _swapExactIn(eKey, i % 2 == 0, 1000e18);
            assertEq(enforceHook.priceMemory(eId).lastBlock, block.number, "memory stepped");
        }
        _nextBlock();
        vm.mockCall(address(oracle), abi.encodeWithSignature("rate()"), hex"01"); // not 32 bytes
        vm.mockCall(address(oracle), abi.encodeWithSignature("lastUpdate()"), abi.encode(type(uint256).max));
        _swapExactIn(eKey, true, 1000e18);
        assertEq(enforceHook.priceMemory(eId).lastBlock, block.number, "memory stepped on a malformed answer");
    }

    /// B2 (C6): after NAV moved past the old active range, a rebase still re-centres the base and leaves the active
    ///     idle instead of failing the whole unlock on the re-add.
    function test_RebaseSkipsStaleActive() public {
        _nextBlock();
        _setActive(eVault, _containingPlan(eVault, 30));
        (, uint128 before) = eVault.positions();
        assertGt(before, 0);

        _accrue(40);
        for (uint256 i; i < 5; ++i) {
            vm.warp(block.timestamp + 1 days);
            vm.roll(block.number + 100);
            oracle.update();
        }
        (,, int24 nav,) = enforceHook.bandOf(eId);
        _pushTo(eKey, nav);
        vm.warp(block.timestamp + 2 hours);
        vm.roll(block.number + 600);
        oracle.update();

        vm.prank(lpOwner);
        eVault.rebaseBase();
        (uint128 base, uint128 active) = eVault.positions();
        assertGt(base, 0, "base re-centred");
        assertEq(active, 0, "stale active skipped, tokens idle");
    }

    /// B4 (C2): a second base range while the first still holds liquidity is RANGE_STACKED, not a second valuation.
    function test_BaseStackRejected() public {
        _admit(enforceHook, eKey);
        _nextBlock();
        Snapshot memory s = enforceHook.snapshot(eId);
        rogue.modify(eKey, ModifyLiquidityParams(s.bandLo - 10, s.bandHi + 10, 1e22, Salts.BASE), _hd(Action.REBASE));
        try rogue.modify(
            eKey, ModifyLiquidityParams(s.bandLo - 11, s.bandHi + 10, 1e22, Salts.BASE), _hd(Action.REBASE)
        ) {
            fail();
        } catch (bytes memory r) {
            (bool ok, uint8 reason,,,,,,) = vaultImpl.decodeRejection(r, address(enforceHook));
            assertTrue(ok, "a soft reject");
            assertEq(reason, 9, "RANGE_STACKED");
        }
    }

    /// B7 (C15): after the curator revokes the vault, the cooldown reset fails, and the owner can still rotate.
    function test_RotationWorksAfterRevocation() public {
        vm.prank(curator);
        enforceHook.setVaultApproval(eId, address(eVault), false);
        address next = makeAddr("next allocator");
        vm.prank(lpOwner);
        eVault.setAllocator(next);
        assertEq(eVault.allocator(), next);
    }

    // ------------------------------------------------------------ known limitations: R8 pinned, R2/R3/R9/R10 fixed

    /// R8 (B3): a falling NAV is stored as-is (SPEC §5); the way back up is capped per day.
    function test_R8_FallingNavStoredAsIsRecoversAtTheCap() public {
        uint256 r0 = oracle.rate();
        uint256 low = r0 * 9_990 / 10_000; // 10 bps down
        vm.mockCall(address(susde), abi.encodeWithSignature("convertToAssets(uint256)", 1e18), abi.encode(low));
        vm.warp(block.timestamp + 1);
        oracle.update();
        assertEq(oracle.rate(), low, "the drop is stored at once, uncapped");
        vm.clearMockedCalls(); // the raw NAV is back at r0
        vm.warp(block.timestamp + 1 hours);
        oracle.update();
        assertLt(oracle.rate(), r0, "but climbs back only at the daily cap");
        assertEq(oracle.rate(), low * (1e18 + oracle.capPerDay() * 1 hours / 1 days) / 1e18);
    }

    /// R9 (B5), fixed: a stacked range is refused in both modes. The twin used to record it as a verdict and overwrite
    ///     the stored range, leaving the older range live but untracked.
    function test_R9_ShadowRefusesAStackedRange() public {
        _admit(shadowHook, sKey);
        _nextBlock();
        Snapshot memory s = shadowHook.snapshot(sId);
        rogue.modify(sKey, ModifyLiquidityParams(s.bandLo - 10, s.bandHi + 10, 1e24, Salts.BASE), _hd(Action.REBASE));
        Plan memory p = _containingPlan(sVault, 40);
        rogue.modify(sKey, ModifyLiquidityParams(p.tickLower, p.tickUpper, 1e20, Salts.ACTIVE), _hd(Action.REBALANCE));
        vm.warp(block.timestamp + 5 hours);
        oracle.update();
        _nextBlock();
        try rogue.modify(
            sKey, ModifyLiquidityParams(p.tickLower - 1, p.tickUpper - 1, 1e20, Salts.ACTIVE), _hd(Action.REBALANCE)
        ) {
            fail("a stacked range must be refused on the twin too");
        } catch (bytes memory r) {
            (bool ok, uint8 reason,,,,,,) = vaultImpl.decodeRejection(r, address(shadowHook));
            assertTrue(ok, "a HookRejected");
            assertEq(reason, uint8(Reason.RANGE_STACKED));
        }
        (,, int24 aL, int24 aU,,) = shadowHook.vaultState(sId, address(rogue));
        assertEq(aL, p.tickLower, "the recorded range is kept");
        assertEq(aU, p.tickUpper);
        (uint128 stacked,,) = pm.getPositionInfo(sId, address(rogue), p.tickLower - 1, p.tickUpper - 1, Salts.ACTIVE);
        assertEq(stacked, 0, "no second range");
    }

    /// R9, the review's case: a stacked range that also breaks a rule checked earlier (here it doesn't cover the price,
    ///     NOT_CONTAINED) is refused on the twin too, not recorded as a soft verdict over the live range.
    function test_R9_StackedRangeFailingAnotherRuleIsRefusedToo() public {
        _admit(shadowHook, sKey);
        _nextBlock();
        Snapshot memory s = shadowHook.snapshot(sId);
        rogue.modify(sKey, ModifyLiquidityParams(s.bandLo - 10, s.bandHi + 10, 1e24, Salts.BASE), _hd(Action.REBASE));
        Plan memory p = _containingPlan(sVault, 40);
        rogue.modify(sKey, ModifyLiquidityParams(p.tickLower, p.tickUpper, 1e20, Salts.ACTIVE), _hd(Action.REBALANCE));
        vm.warp(block.timestamp + 5 hours);
        oracle.update();
        _nextBlock();
        try rogue.modify(
            sKey, ModifyLiquidityParams(p.tickLower + 100, p.tickUpper + 100, 1e20, Salts.ACTIVE), _hd(Action.REBALANCE)
        ) {
            fail("a stacked range must be refused whatever else it breaks");
        } catch (bytes memory r) {
            (bool ok, uint8 reason,,,,,,) = vaultImpl.decodeRejection(r, address(shadowHook));
            assertTrue(ok, "a HookRejected");
            assertEq(reason, uint8(Reason.RANGE_STACKED));
        }
        (,, int24 aL, int24 aU,,) = shadowHook.vaultState(sId, address(rogue));
        assertEq(aL, p.tickLower, "the recorded range is kept");
        assertEq(aU, p.tickUpper);
    }

    /// R10 (B9), fixed: migrateTo moves capital only to a vault on the same pool, so a protected vault's capital can't
    ///     be moved onto the unprotected twin. The owner can still withdraw and deposit anywhere.
    function test_R10_MigrateOnlyWithinTheSamePool() public {
        MandateVault target = _newVault(sKey, lpOwner, allocator);
        vm.prank(lpOwner);
        vm.expectRevert(MandateVault.BadMigrationTarget.selector);
        eVault.migrateTo(address(target), allocator);
        MandateVault same = _newVault(eKey, lpOwner, allocator);
        vm.prank(lpOwner);
        eVault.migrateTo(address(same), allocator);
        assertGt(usde.balanceOf(address(same)) + susde.balanceOf(address(same)), 0, "same pool: migrated");
    }

    /// R3, fixed: queueing a code hash that is already listed or queued is refused, so it can't restart the 7 days.
    function test_R3_QueueRefusesAListedHash() public {
        bytes32 ch = cloneCodehash(address(vaultImpl));
        vm.expectRevert(SubstrateMandateHook.AlreadyQueued.selector);
        enforceHook.queueImplementation(ch);
        assertLe(enforceHook.implActiveAt(ch), block.timestamp, "still active");
        // the owner can still remove it and queue it again on purpose: a new 7-day wait
        enforceHook.removeImplementation(ch);
        enforceHook.queueImplementation(ch);
        assertEq(enforceHook.implActiveAt(ch), block.timestamp + 7 days);
    }

    /// R2, fixed: the band read in beforeSwap gets a fixed gas budget, so an oracle that burns gas can't take the swap
    ///     down with it. The price memory still takes its step, unanchored, as with a stale oracle.
    function test_R2_GasBurningOracleCantBlockASwap() public {
        vm.etch(address(oracle), address(new GasBurner()).code);
        _nextBlock();
        vm.prank(trader);
        swapper.swap{gas: 600_000}(eKey, true, 1_000e18, 0);
        assertEq(enforceHook.priceMemory(eId).lastBlock, block.number, "the memory stepped");
    }

    function _admit(SubstrateMandateHook h, PoolKey memory key) internal {
        vm.prank(curator);
        h.setVaultApproval(key.toId(), address(rogue), true);
        h.queueImplementation(address(rogue).codehash);
        vm.warp(block.timestamp + 7 days + 1);
        oracle.update();
        vm.mockCall(address(factory), abi.encodeCall(IPoolFactory.isVault, (address(rogue))), abi.encode(true));
    }

    function _hd(Action a) internal pure returns (bytes memory) {
        return abi.encode(uint256(a));
    }
}

/// @notice An oracle whose reads burn every bit of gas they are given.
contract GasBurner {
    function rate() external view returns (uint256 r) {
        while (gasleft() > 0) {
            r = uint256(keccak256(abi.encode(r, gasleft())));
        }
    }

    function lastUpdate() external view returns (uint64) {
        return uint64(block.timestamp);
    }
}
