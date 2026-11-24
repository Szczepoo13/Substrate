// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {Mandate} from "./MandateTypes.sol";
import {INavOracle} from "../interfaces/INavOracle.sol";

/// @notice All token-orientation work lives here.
/// @dev `rate` = asset per 1e18 yield token (NAV). Pool price is always token1/token0.
///      yieldIsCurrency1 (demo: c0 = USDe, c1 = sUSDe): price = 1e18 / rate, and a discount of the
///      yield token (fewer assets per yield token) is a HIGHER tick.
///      yield is currency0: price = rate / 1e18, and a discount is a LOWER tick.
///      bps are applied as ticks (1 tick = 1.0001x ~= 1 bp).
library MandateLib {
    error BadRate();

    uint256 internal constant ONE = 1e18;
    // Keep NAV inside a range where 2^192-scaled math can't overflow and TickMath can't revert.
    uint256 internal constant MIN_RATE = 1e9;
    uint256 internal constant MAX_RATE = 1e27;

    /// @notice What a pool's rules are, in one hash: the mandate, the reference price it is measured against, which
    ///         side is the yield token (it decides where the band sits) and whether outside LPs are let in (R4).
    function hash(Mandate memory m, INavOracle oracle, bool yieldIsCurrency1, bool open)
        internal
        pure
        returns (bytes32)
    {
        return keccak256(abi.encode(m, oracle, yieldIsCurrency1, open));
    }

    function sqrtPriceAtNav(uint256 rate, bool yieldIsCurrency1) internal pure returns (uint160) {
        if (rate < MIN_RATE || rate > MAX_RATE) revert BadRate();
        uint256 priceX192 =
            yieldIsCurrency1 ? FullMath.mulDiv(ONE, 1 << 192, rate) : FullMath.mulDiv(rate, 1 << 192, ONE);
        uint256 s = Math.sqrt(priceX192);
        if (s < TickMath.MIN_SQRT_PRICE || s >= TickMath.MAX_SQRT_PRICE) revert BadRate();
        return uint160(s);
    }

    /// @notice NAV tick (floor) and its ceiling (navTick or navTick + 1 when NAV sits strictly inside a tick).
    function navTicks(uint256 rate, bool yieldIsCurrency1) internal pure returns (int24 navFloor, int24 navCeil) {
        uint160 s = sqrtPriceAtNav(rate, yieldIsCurrency1);
        navFloor = TickMath.getTickAtSqrtPrice(s);
        navCeil = TickMath.getSqrtPriceAtTick(navFloor) == s ? navFloor : navFloor + 1;
    }

    /// @notice Band [bandLo, bandHi] in pool ticks, rounded outward. A tick t is in band iff bandLo <= t < bandHi.
    function toPoolTicks(uint256 rate, uint16 maxDiscountBps, uint16 premiumTolBps, bool yieldIsCurrency1)
        internal
        pure
        returns (int24 bandLo, int24 bandHi, int24 navTick)
    {
        (int24 navFloor, int24 navCeil) = navTicks(rate, yieldIsCurrency1);
        navTick = navFloor;
        // discount side is above NAV when yield is currency1, below NAV otherwise
        (int24 below, int24 above) = yieldIsCurrency1
            ? (int24(uint24(premiumTolBps)), int24(uint24(maxDiscountBps)))
            : (int24(uint24(maxDiscountBps)), int24(uint24(premiumTolBps)));
        bandLo = navFloor - below;
        bandHi = navCeil + above;
        if (bandLo < TickMath.MIN_TICK) bandLo = TickMath.MIN_TICK;
        if (bandHi > TickMath.MAX_TICK) bandHi = TickMath.MAX_TICK;
    }
}
