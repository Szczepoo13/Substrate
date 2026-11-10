// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {TransientStateLibrary} from "@uniswap/v4-core/src/libraries/TransientStateLibrary.sol";
import {CurrencySettler} from "@openzeppelin/uniswap-hooks/src/utils/CurrencySettler.sol";

/// @notice Arbitrary LP code: calls modifyLiquidity with whatever params and hookData it is given.
///         Tests make it "admitted" to check that the hook itself (not the vault code) enforces the rules.
contract RogueLP is IUnlockCallback {
    using CurrencySettler for Currency;
    using TransientStateLibrary for IPoolManager;

    IPoolManager public immutable pm;

    constructor(IPoolManager _pm) {
        pm = _pm;
    }

    function modify(PoolKey calldata key, ModifyLiquidityParams calldata p, bytes calldata hookData) external {
        pm.unlock(abi.encode(key, p, hookData));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        (PoolKey memory key, ModifyLiquidityParams memory p, bytes memory hd) =
            abi.decode(data, (PoolKey, ModifyLiquidityParams, bytes));
        pm.modifyLiquidity(key, p, hd);
        _settle(key.currency0);
        _settle(key.currency1);
        return "";
    }

    function _settle(Currency c) internal {
        int256 d = pm.currencyDelta(address(this), c);
        if (d < 0) c.settle(pm, address(this), uint256(-d), false);
        else if (d > 0) c.take(pm, address(this), uint256(d), false);
    }
}
