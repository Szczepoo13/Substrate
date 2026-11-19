// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {MandateFixture, LocalInfra, ForkInfra, SdaiForkInfra} from "./utils/MandateFixture.sol";
import {IMandateHook} from "../src/interfaces/IMandateHook.sol";
import {IMandateVault} from "../src/interfaces/IMandateVault.sol";
import {Plan, Reason, Snapshot, Mandate} from "../src/libraries/MandateTypes.sol";
import {PolicyLib} from "../src/libraries/PolicyLib.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";

/// @notice Headline tests (SPEC §10). Run on mock infra AND on a mainnet fork with real sUSDe/USDe.
abstract contract HeadlineBase is MandateFixture {
    /// Push the price, then rebalance in the same block: ENFORCE rejects (INTRA_BLOCK); SHADOW executes and the
    /// attacker's swap back through the new active range costs the SHADOW vault real value.
    function test_SameBlockPush() public {
        _nextBlock();
        uint256 eBefore = _vaultValueAtNav(eVault);
        uint256 sBefore = _vaultValueAtNav(sVault);
        int24 t0 = _tick(eId);

        // attacker pushes +20 ticks (sUSDe cheaper), still inside the band
        _pushTo(eKey, t0 + 20);
        _pushTo(sKey, t0 + 20);
        assertEq(_tick(eId), t0 + 20);

        // allocator (bot / AI agent) rebalances in the same block around the pushed price
        Plan memory pe = _containingPlan(eVault, 40);
        Plan memory ps = _containingPlan(sVault, 40);

        _expectRejected(eVault, Reason.INTRA_BLOCK);
        _setActive(eVault, pe);
        (, uint128 eActive) = eVault.positions();
        assertEq(eActive, 0, "ENFORCE: rejected, no active position");

        _setActive(sVault, ps);
        (, uint128 sActive) = sVault.positions();
        assertGt(sActive, 0, "SHADOW: executed");

        // attacker swaps back to the start price in the same block
        _pushTo(eKey, t0);
        _pushTo(sKey, t0);

        uint256 eAfter = _vaultValueAtNav(eVault);
        uint256 sAfter = _vaultValueAtNav(sVault);
        int256 eDelta = int256(eAfter) - int256(eBefore);
        int256 sDelta = int256(sAfter) - int256(sBefore);
        emit log_named_decimal_int("ENFORCE vault PnL at NAV (sUSDe)", eDelta, 18);
        emit log_named_decimal_int("SHADOW  vault PnL at NAV (sUSDe)", sDelta, 18);
        emit log_named_decimal_int("$ blocked (sUSDe units)", eDelta - sDelta, 18);
        assertGt(eDelta, sDelta, "the hook saved value");
    }

    /// Slow multi-block drag with no arbitrage, slow enough to keep the price memory close. The rebalance then
    /// passes, but containment forces the active range to keep covering NAV. Prints the attacker's cost per bps.
    function test_DragWithCoverage() public {
        _nextBlock();
        int24 nav = enforceHook.snapshot(eId).navTick;
        int24 t0 = _tick(eId);
        uint256 v0 = _traderValueAtNav();

        int24 dragTicks = 20;
        for (int24 i = 1; i <= dragTicks; ++i) {
            _passTime(120);
            _pushTo(eKey, t0 + i);
        }
        // let the price memory catch up without new pushes
        bool passed;
        for (uint256 k; k < 10 && !passed; ++k) {
            _passTime(120);
            Snapshot memory s = enforceHook.snapshot(eId);
            passed = _abs(s.prevClose - s.ema) <= 4;
        }
        assertTrue(passed, "price memory converged");
        assertEq(_tick(eId), t0 + dragTicks);

        // a range that drops NAV is rejected
        Plan memory bad = _containingPlan(eVault, 40);
        bad.tickLower = nav + 1;
        bad.tickUpper = bad.tickLower + 40;
        _expectRejected(eVault, Reason.NOT_CONTAINED);
        _setActive(eVault, bad);

        // a covering range passes and contains NAV
        Plan memory p = _containingPlan(eVault, 40);
        _setActive(eVault, p);
        (, uint128 a) = eVault.positions();
        assertGt(a, 0, "covering plan executed");
        assertLe(eVault.activeL(), nav - 5, "active covers NAV - margin");
        assertGt(eVault.activeU(), nav + 5);

        uint256 v1 = _traderValueAtNav();
        uint256 cost = v0 > v1 ? v0 - v1 : 0;
        emit log_named_decimal_uint("attacker cost at NAV (sUSDe)", cost, 18);
        emit log_named_decimal_uint("cost per bps dragged (sUSDe)", cost / uint256(uint24(dragTicks)), 18);
        assertGt(cost, 0, "dragging without arbitrage costs the attacker");
    }

    /// An active range that doesn't contain tick, EMA and NAV +- margin is rejected.
    function test_OneSidedRejected() public {
        _nextBlock();
        Snapshot memory s = enforceHook.snapshot(eId);
        Plan memory p = _containingPlan(eVault, 40);
        // one-sided above the price
        p.tickLower = s.tick + 1;
        p.tickUpper = p.tickLower + 40;
        _expectRejected(eVault, Reason.NOT_CONTAINED);
        _setActive(eVault, p);
        // one-sided below the price
        p.tickUpper = s.tick;
        p.tickLower = p.tickUpper - 40;
        _expectRejected(eVault, Reason.NOT_CONTAINED);
        _setActive(eVault, p);
        (, uint128 a) = eVault.positions();
        assertEq(a, 0);
    }

    /// Owner exit works with a pushed price, a revoked approval, a stale oracle and a frozen allocator.
    function test_OwnerExitAlways() public {
        _nextBlock();
        _setActive(eVault, _containingPlan(eVault, 40));
        (uint128 b, uint128 a) = eVault.positions();
        assertGt(a, 0);
        assertGt(b, 0);

        _pushTo(eKey, _tick(eId) + 200); // far out of band
        vm.prank(curator);
        enforceHook.setVaultApproval(eId, address(eVault), false); // revoked
        vm.prank(lpOwner);
        eVault.setAllocator(address(0xdead)); // frozen allocator
        vm.warp(block.timestamp + 3 days); // stale oracle
        vm.mockCallRevert(address(oracle), abi.encodeWithSignature("update()"), "oracle down");

        uint256 u0 = usde.balanceOf(lpOwner);
        uint256 s0 = susde.balanceOf(lpOwner);
        vm.prank(lpOwner);
        eVault.withdraw(10_000);
        (b, a) = eVault.positions();
        assertEq(b, 0, "base fully withdrawn");
        assertEq(a, 0, "active fully withdrawn");
        assertEq(usde.balanceOf(address(eVault)), 0);
        assertEq(susde.balanceOf(address(eVault)), 0);
        assertGt(usde.balanceOf(lpOwner) + susde.balanceOf(lpOwner), u0 + s0);
    }

    /// The same plan is rejected in ENFORCE and executes in SHADOW, which emits HookVerdict(false).
    function test_ShadowExecutes() public {
        _nextBlock();
        Plan memory p = _containingPlan(eVault, 40);
        p.tickLower = _tick(eId) + 1; // one-sided: NOT_CONTAINED
        p.tickUpper = p.tickLower + 40;
        p.liquidity = _maxActiveLiq(eVault, p.tickLower, p.tickUpper) / 3; // one-sided needs only USDe

        _expectRejected(eVault, Reason.NOT_CONTAINED);
        _setActive(eVault, p);

        vm.expectEmit(true, true, false, false, address(shadowHook));
        emit IMandateHook.HookVerdict(sId, address(sVault), false, uint8(Reason.NOT_CONTAINED), 0, 0, 0, 0);
        _setActive(sVault, p);

        (, uint128 eA) = eVault.positions();
        (, uint128 sA) = sVault.positions();
        assertEq(eA, 0, "ENFORCE blocked");
        assertEq(sA, p.liquidity, "SHADOW executed");
    }

    function _traderValueAtNav() internal view returns (uint256) {
        (,, int24 navTick,) = enforceHook.bandOf(eId);
        return susde.balanceOf(trader) + _toToken1AtTick(navTick, usde.balanceOf(trader));
    }

    function _toToken1AtTick(int24 t, uint256 a0) internal pure returns (uint256) {
        return PolicyLib.toToken1(TickMath.getSqrtPriceAtTick(t), a0);
    }

    function _abs(int24 x) internal pure returns (uint24) {
        return uint24(x < 0 ? -x : x);
    }
}

contract HeadlineLocalTest is HeadlineBase, LocalInfra {}

contract HeadlineForkTest is HeadlineBase, ForkInfra {}

/// The same five headline properties on a second asset (DAI/sDAI on the mainnet fork): same bytecode, same mandate.
contract HeadlineSdaiForkTest is HeadlineBase, SdaiForkInfra {}
