// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {TransientStateLibrary} from "@uniswap/v4-core/src/libraries/TransientStateLibrary.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {CurrencySettler} from "@openzeppelin/uniswap-hooks/src/utils/CurrencySettler.sol";

/// @notice Test/demo-only swap router: swaps until a price limit (or amount) and settles from the caller.
contract SwapHelper is IUnlockCallback {
    using CurrencySettler for Currency;
    using TransientStateLibrary for IPoolManager;
    using StateLibrary for IPoolManager;
    using PoolIdLibrary for PoolKey;

    IPoolManager public immutable pm;

    constructor(IPoolManager _pm) {
        pm = _pm;
    }

    /// @notice Exact-input swap of up to `amountIn`, stopping at `sqrtPriceLimitX96` (0 = no limit).
    function swap(PoolKey calldata key, bool zeroForOne, uint256 amountIn, uint160 sqrtPriceLimitX96)
        external
        returns (BalanceDelta delta)
    {
        if (sqrtPriceLimitX96 == 0) {
            sqrtPriceLimitX96 = zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        }
        delta = abi.decode(
            pm.unlock(abi.encode(msg.sender, key, SwapParams(zeroForOne, -int256(amountIn), sqrtPriceLimitX96))),
            (BalanceDelta)
        );
    }

    /// @notice Push the price to `targetTick` using at most `maxIn` of the input token.
    function swapToTick(PoolKey calldata key, int24 targetTick, uint256 maxIn) external returns (BalanceDelta delta) {
        uint160 target = TickMath.getSqrtPriceAtTick(targetTick);
        (uint160 cur,,,) = pm.getSlot0(key.toId());
        if (cur == target) return delta;
        bool zeroForOne = target < cur;
        delta = abi.decode(
            pm.unlock(abi.encode(msg.sender, key, SwapParams(zeroForOne, -int256(maxIn), target))), (BalanceDelta)
        );
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(pm), "only pm");
        (address payer, PoolKey memory key, SwapParams memory p) = abi.decode(data, (address, PoolKey, SwapParams));
        BalanceDelta delta = pm.swap(key, p, "");
        _settle(key.currency0, payer);
        _settle(key.currency1, payer);
        return abi.encode(delta);
    }

    function _settle(Currency c, address payer) internal {
        int256 d = pm.currencyDelta(address(this), c);
        if (d < 0) c.settle(pm, payer, uint256(-d), false);
        else if (d > 0) c.take(pm, payer, uint256(d), false);
    }
}
