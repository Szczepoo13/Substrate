// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {SqrtPriceMath} from "@uniswap/v4-core/src/libraries/SqrtPriceMath.sol";
import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";

/// @notice Position valuation used by the ratio and cap checks.
library PolicyLib {
    /// @notice Token amounts of `liquidity` in [tickLower, tickUpper) at `sqrtP`, rounded down.
    function amounts(uint160 sqrtP, uint128 liquidity, int24 tickLower, int24 tickUpper)
        internal
        pure
        returns (uint256 a0, uint256 a1)
    {
        if (liquidity == 0 || tickLower >= tickUpper) return (0, 0);
        uint160 sA = TickMath.getSqrtPriceAtTick(tickLower);
        uint160 sB = TickMath.getSqrtPriceAtTick(tickUpper);
        if (sqrtP <= sA) {
            a0 = SqrtPriceMath.getAmount0Delta(sA, sB, liquidity, false);
        } else if (sqrtP >= sB) {
            a1 = SqrtPriceMath.getAmount1Delta(sA, sB, liquidity, false);
        } else {
            a0 = SqrtPriceMath.getAmount0Delta(sqrtP, sB, liquidity, false);
            a1 = SqrtPriceMath.getAmount1Delta(sA, sqrtP, liquidity, false);
        }
    }

    /// @notice Amount of token0 expressed in token1 at `sqrtP` (price = sqrtP^2 / 2^192), rounded down.
    function toToken1(uint160 sqrtP, uint256 a0) internal pure returns (uint256) {
        return FullMath.mulDiv(FullMath.mulDiv(a0, sqrtP, 1 << 96), sqrtP, 1 << 96);
    }

    /// @notice Position value in token1 units at `sqrtP`.
    function value(uint160 sqrtP, uint128 liquidity, int24 tickLower, int24 tickUpper) internal pure returns (uint256) {
        (uint256 a0, uint256 a1) = amounts(sqrtP, liquidity, tickLower, tickUpper);
        return a1 + toToken1(sqrtP, a0);
    }

    function absDiff(int256 a, int256 b) internal pure returns (uint256) {
        return a >= b ? uint256(a - b) : uint256(b - a);
    }
}
