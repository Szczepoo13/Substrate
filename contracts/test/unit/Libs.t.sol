// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {LocalEma} from "../../src/libraries/LocalEma.sol";
import {MandateLib} from "../../src/libraries/MandateLib.sol";
import {PolicyLib} from "../../src/libraries/PolicyLib.sol";
import {PriceMemory} from "../../src/libraries/MandateTypes.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";

contract LibHarness {
    function sqrtPriceAtNav(uint256 rate, bool y1) external pure returns (uint160) {
        return MandateLib.sqrtPriceAtNav(rate, y1);
    }
}

contract LocalEmaTest is Test {
    int256 constant Q = 1 << 32;

    function _p(uint32 tau, uint32 move) internal pure returns (LocalEma.Params memory) {
        return LocalEma.Params(tau, move, false, 0, 0);
    }

    function _mem(int24 emaTick, uint32 ts) internal pure returns (PriceMemory memory) {
        return PriceMemory(int64(int256(emaTick) * Q), emaTick, ts, 1);
    }

    function test_DtZeroUnchanged() public pure {
        PriceMemory memory m = _mem(-2292, 1000);
        assertEq(LocalEma.step(m, -2000, 1000, _p(600, type(uint32).max)), m.emaQ);
        // a timestamp in the past also changes nothing
        assertEq(LocalEma.step(m, -2000, 999, _p(600, type(uint32).max)), m.emaQ);
    }

    function test_KnownStep() public pure {
        // dt = tau => halfway (unclamped)
        PriceMemory memory m = _mem(0, 0);
        int64 e = LocalEma.step(m, 100, 600, _p(600, type(uint32).max));
        assertEq(e, int64(50 * Q));
    }

    function test_DragClampLimitsInput() public pure {
        // 0.5 tick/s for 12 s => input clamped to +6 ticks, EMA moves 6 * 12/612
        PriceMemory memory m = _mem(0, 0);
        int64 e = LocalEma.step(m, 1000, 12, _p(600, uint32(1 << 31)));
        assertEq(e, int64((6 * Q * 12) / 612));
    }

    function test_AnchorClampsToBand() public pure {
        PriceMemory memory m = _mem(0, 0);
        LocalEma.Params memory p = LocalEma.Params(600, type(uint32).max, true, -10, 30);
        int64 e = LocalEma.step(m, 5000, 600, p);
        assertEq(e, int64(15 * Q), "input clamped to bandHi = 30, halfway");
    }

    function testFuzz_StepBounded(int24 ema, int24 tick, uint32 lastTs, uint64 nowTs, uint32 tau, uint32 move)
        public
        pure
    {
        ema = int24(bound(ema, TickMath.MIN_TICK, TickMath.MAX_TICK));
        tick = int24(bound(tick, TickMath.MIN_TICK, TickMath.MAX_TICK));
        tau = uint32(bound(tau, 1, type(uint32).max));
        PriceMemory memory m = _mem(ema, lastTs);
        int64 e = LocalEma.step(m, tick, nowTs, _p(tau, move));
        // the EMA always lies between the old value and the input
        int256 lo = int256(ema < tick ? ema : tick) * Q;
        int256 hi = int256(ema < tick ? tick : ema) * Q;
        assertGe(int256(e), lo);
        assertLe(int256(e), hi);
    }

    /// Huge dt is clamped to MAX_DT: can't overflow, can't jump past the input.
    function testFuzz_HugeDt(uint64 nowTs) public pure {
        PriceMemory memory m = _mem(TickMath.MIN_TICK, 0);
        int64 e = LocalEma.step(m, TickMath.MAX_TICK, nowTs, _p(1, type(uint32).max));
        assertLe(int256(e), int256(TickMath.MAX_TICK) * Q);
    }

    function test_FloorCeil() public pure {
        assertEq(LocalEma.floorTick(int64(-1)), -1);
        assertEq(LocalEma.ceilTick(int64(-1)), 0);
        assertEq(LocalEma.floorTick(int64(5 * Q)), 5);
        assertEq(LocalEma.ceilTick(int64(5 * Q)), 5);
        assertEq(LocalEma.ceilTick(int64(5 * Q + 1)), 6);
        assertEq(LocalEma.floorTick(int64(-5 * Q - 1)), -6);
    }
}

contract MandateLibTest is Test {
    LibHarness h = new LibHarness();

    function test_OrientationBothOrders() public pure {
        uint256 nav = 1.2575e18;
        // c0 = USDe, c1 = sUSDe: price = 1/NAV, discount above NAV
        (int24 lo1, int24 hi1, int24 n1) = MandateLib.toPoolTicks(nav, 30, 10, true);
        // c0 = sUSDe, c1 = USDe: price = NAV, discount below NAV
        (int24 lo0, int24 hi0, int24 n0) = MandateLib.toPoolTicks(nav, 30, 10, false);
        assertLt(n1, 0);
        assertGt(n0, 0);
        assertApproxEqAbs(int256(n1), -int256(n0), 1, "mirror ticks");
        assertEq(n1 - lo1, 10, "premium side below (yield c1)");
        assertGe(hi1 - n1, 30, "discount side above (yield c1)");
        assertEq(n0 - lo0, 30, "discount side below (yield c0)");
        assertGe(hi0 - n0, 10, "premium side above (yield c0)");

        // a 30 bps discount lands inside the band edge in both orientations
        uint256 disc = nav * 9970 / 10000;
        (,, int24 d1) = MandateLib.toPoolTicks(disc, 30, 10, true);
        (,, int24 d0) = MandateLib.toPoolTicks(disc, 30, 10, false);
        assertGt(d1, n1, "discount = higher tick when yield is c1");
        assertLt(d0, n0, "discount = lower tick when yield is c0");
        assertLe(d1, hi1);
        assertGe(d0, lo0);
    }

    function test_OutwardRounding() public pure {
        // exact tick price: floor == ceil
        (int24 f, int24 c) = MandateLib.navTicks(1e18, true);
        assertEq(f, 0);
        assertEq(c, 0);
        (f, c) = MandateLib.navTicks(1.2575e18, true);
        assertEq(c, f + 1);
    }

    function testFuzz_NavTickMonotone(uint256 a, uint256 b) public pure {
        a = bound(a, 1e15, 1e21);
        b = bound(b, a, 1e21);
        (int24 ta,) = MandateLib.navTicks(a, true);
        (int24 tb,) = MandateLib.navTicks(b, true);
        assertGe(ta, tb, "higher NAV => lower tick when yield is c1");
        (ta,) = MandateLib.navTicks(a, false);
        (tb,) = MandateLib.navTicks(b, false);
        assertLe(ta, tb);
    }

    function test_BadRateReverts() public {
        vm.expectRevert(MandateLib.BadRate.selector);
        h.sqrtPriceAtNav(0, true);
        vm.expectRevert(MandateLib.BadRate.selector);
        h.sqrtPriceAtNav(1e30, true);
    }
}

contract PolicyLibTest is Test {
    function test_ValueSides() public pure {
        uint160 s = TickMath.getSqrtPriceAtTick(0);
        // range above price: only token0; below: only token1
        (uint256 a0, uint256 a1) = PolicyLib.amounts(s, 1e18, 10, 20);
        assertGt(a0, 0);
        assertEq(a1, 0);
        (a0, a1) = PolicyLib.amounts(s, 1e18, -20, -10);
        assertEq(a0, 0);
        assertGt(a1, 0);
        assertEq(PolicyLib.value(s, 0, -10, 10), 0);
        assertEq(PolicyLib.value(s, 1e18, 10, 10), 0);
    }

    function testFuzz_ValueLinear(uint128 l) public pure {
        l = uint128(bound(l, 1e6, 1e30));
        uint160 s = TickMath.getSqrtPriceAtTick(-2292);
        uint256 v1 = PolicyLib.value(s, l, -2320, -2260);
        uint256 v2 = PolicyLib.value(s, l * 2, -2320, -2260);
        assertApproxEqAbs(v2, 2 * v1, 4);
    }
}
