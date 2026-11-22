// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {LocalInfra} from "../utils/MandateFixture.sol";
import {RogueLP} from "../utils/RogueLP.sol";
import {IPoolFactory} from "../../src/interfaces/IPoolFactory.sol";
import {SubstrateMandateHook} from "../../src/SubstrateMandateHook.sol";
import {Plan, Snapshot, Action, Salts} from "../../src/libraries/MandateTypes.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";

/// @notice Paths a pre-submission red team (22.11.2026, items B1-B9 against the spec's pseudocode) asked about that
///         had no test of their own. All pass on the current code; docs/KNOWN_LIMITATIONS.md has the rest (R2, R8-R10).
contract RedTeamTest is LocalInfra {
    using PoolIdLibrary for PoolKey;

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
