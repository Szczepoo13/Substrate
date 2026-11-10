// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ForkConfig} from "../utils/ForkConfig.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {CustomRevert} from "@uniswap/v4-core/src/libraries/CustomRevert.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IERC4626} from "@openzeppelin/contracts/interfaces/IERC4626.sol";

/// @dev Minimal hook that always rejects adds with a custom error carrying values.
contract SpikeHook {
    error Nope(uint8 reason, int24 tick);

    function beforeAddLiquidity(address, PoolKey calldata, ModifyLiquidityParams calldata, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        revert Nope(7, -42);
    }
}

/// @dev Calls modifyLiquidity inside unlock; the outer caller catches and inspects revert data.
contract SpikeCaller is IUnlockCallback {
    IPoolManager public immutable pm;

    error OwnVaultError(uint256 x);

    constructor(IPoolManager _pm) {
        pm = _pm;
    }

    function add(PoolKey memory key) external returns (bytes memory err) {
        try this.doUnlock(key) {}
        catch (bytes memory r) {
            err = r;
        }
    }

    function ownError() external returns (bytes memory err) {
        try this.doOwnError() {}
        catch (bytes memory r) {
            err = r;
        }
    }

    function doUnlock(PoolKey memory key) external {
        pm.unlock(abi.encode(key, false));
    }

    function doOwnError() external {
        pm.unlock(
            abi.encode(PoolKey(Currency.wrap(address(0)), Currency.wrap(address(0)), 0, 0, IHooks(address(0))), true)
        );
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        (PoolKey memory key, bool own) = abi.decode(data, (PoolKey, bool));
        if (own) revert OwnVaultError(99);
        pm.modifyLiquidity(key, ModifyLiquidityParams(-100, 100, 1e18, bytes32(0)), "");
        return "";
    }
}

/// @notice Step 1 spike: facts the rest of the build depends on. See docs/spike.md.
contract SpikeTest is ForkConfig {
    using StateLibrary for IPoolManager;

    IPoolManager pm;

    function setUp() public {
        _fork();
        pm = IPoolManager(POOL_MANAGER);
    }

    /// (a) A hook revert reaches the caller as WrappedError(target, selector, reason, details); unlock does not wrap.
    function test_SpikeA_WrappedErrorDecode() public {
        address hookAddr = address(uint160(Hooks.BEFORE_ADD_LIQUIDITY_FLAG) | (uint160(0xBEEF) << 144));
        deployCodeTo("Spike.t.sol:SpikeHook", hookAddr);
        PoolKey memory key = PoolKey(Currency.wrap(USDE), Currency.wrap(SUSDE), 100, 1, IHooks(hookAddr));
        pm.initialize(key, TickMath.getSqrtPriceAtTick(0));

        SpikeCaller c = new SpikeCaller(pm);
        bytes memory err = c.add(key);
        assertEq(bytes4(err), CustomRevert.WrappedError.selector, "outer selector");

        (address target, bytes4 sel, bytes memory reason, bytes memory details) =
            abi.decode(_slice4(err), (address, bytes4, bytes, bytes));
        assertEq(target, hookAddr, "target = hook");
        assertEq(sel, SpikeHook.beforeAddLiquidity.selector, "selector = beforeAddLiquidity");
        assertEq(bytes4(reason), SpikeHook.Nope.selector, "reason = hook error");
        (uint8 r, int24 t) = abi.decode(_slice4(reason), (uint8, int24));
        assertEq(r, 7);
        assertEq(t, -42);
        assertEq(bytes4(details), Hooks.HookCallFailed.selector, "details = HookCallFailed");

        // Errors raised in unlockCallback arrive raw (unwrapped).
        bytes memory own = c.ownError();
        assertEq(bytes4(own), SpikeCaller.OwnVaultError.selector, "own error unwrapped");
    }

    /// (b)+(c) Canonical PoolManager on chain id 1, sUSDe/USDe init at 1/NAV, currency0 = USDe.
    function test_SpikeBC_CanonicalInitAndOrientation() public {
        assertEq(block.chainid, 1);
        assertTrue(USDE < SUSDE, "USDe sorts first => currency0 = USDe");

        uint256 nav = IERC4626(SUSDE).convertToAssets(1e18);
        assertGt(nav, 1e18, "sUSDe worth more than 1 USDe");

        // price = token1/token0 = sUSDe per USDe = 1e18 / nav
        uint160 sqrtP = uint160(Math.sqrt(FullMath.mulDiv(1e18, 1 << 192, nav)));
        int24 navTick = TickMath.getTickAtSqrtPrice(sqrtP);
        assertLt(navTick, 0, "1/NAV < 1 => negative tick");

        address hookAddr = address(uint160(Hooks.BEFORE_ADD_LIQUIDITY_FLAG) | (uint160(0xCAFE) << 144));
        deployCodeTo("Spike.t.sol:SpikeHook", hookAddr);
        PoolKey memory key = PoolKey(Currency.wrap(USDE), Currency.wrap(SUSDE), 100, 1, IHooks(hookAddr));
        int24 tick = pm.initialize(key, sqrtP);
        assertEq(tick, navTick);

        // A discount (sUSDe cheaper than NAV => more sUSDe per USDe) is a HIGHER tick.
        uint256 discounted = nav * 9970 / 10000; // 30 bps discount
        uint160 sqrtD = uint160(Math.sqrt(FullMath.mulDiv(1e18, 1 << 192, discounted)));
        int24 discTick = TickMath.getTickAtSqrtPrice(sqrtD);
        assertGt(discTick, navTick, "discount => higher tick");
        assertApproxEqAbs(discTick - navTick, 30, 1, "30 bps ~= 30 ticks");
        emit log_named_int("navTick", navTick);
        emit log_named_uint("nav", nav);
    }

    /// (d) Block/time control inside forge: same-block detection uses block.number, EMA uses timestamp.
    function test_SpikeD_BlockControl() public {
        uint256 b0 = block.number;
        uint256 t0 = block.timestamp;
        vm.roll(b0 + 1);
        vm.warp(t0 + 12);
        assertEq(block.number, b0 + 1);
        assertEq(block.timestamp, t0 + 12);
    }

    function _slice4(bytes memory b) internal pure returns (bytes memory out) {
        out = new bytes(b.length - 4);
        for (uint256 i; i < out.length; ++i) {
            out[i] = b[i + 4];
        }
    }
}
