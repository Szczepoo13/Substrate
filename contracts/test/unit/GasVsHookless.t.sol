// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {LocalInfra} from "../utils/MandateFixture.sol";
import {RogueLP} from "../utils/RogueLP.sol";
import {IPoolFactory} from "../../src/interfaces/IPoolFactory.sol";
import {Snapshot, Action, Salts} from "../../src/libraries/MandateTypes.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";

/// @notice What the hook costs, next to the same pool without it: same PoolManager, tokens, fee, price and liquidity.
///         Run with `forge test --match-contract GasVsHookless --isolate -vv`: each call is then its own transaction
///         (cold storage, as on chain), measured with vm.lastCallGas.
contract GasVsHooklessTest is LocalInfra {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    PoolKey plainKey;
    RogueLP lp;

    function setUp() public override {
        super.setUp();
        plainKey = PoolKey(eKey.currency0, eKey.currency1, eKey.fee, eKey.tickSpacing, IHooks(address(0)));
        (uint160 sqrtP,,,) = pm.getSlot0(eId);
        pm.initialize(plainKey, sqrtP);
        // the protected pool's liquidity, mirrored: the vault's base range and amount
        (uint128 baseLiq,) = eVault.positions();
        lp = new RogueLP(pm);
        _fund(address(lp), 10_000_000e18, 10_000_000e18);
        lp.modify(
            plainKey, ModifyLiquidityParams(eVault.baseL(), eVault.baseU(), int256(uint256(baseLiq)), Salts.BASE), ""
        );
    }

    function _swapGas(PoolKey memory key) internal returns (uint256) {
        vm.prank(trader);
        swapper.swap(key, true, 100e18, 0);
        return vm.lastCallGas().gasTotalUsed;
    }

    function test_GasSwapVsHookless() public {
        // warm both pools up (fee growth and ticks already non-zero), so neither pays a first-ever write
        _nextBlock();
        for (uint256 i; i < 2; ++i) {
            vm.prank(trader);
            swapper.swap(plainKey, i == 0, 100e18, 0);
            vm.prank(trader);
            swapper.swap(eKey, i == 0, 100e18, 0);
        }
        _nextBlock();
        uint256 plainFirst = _swapGas(plainKey);
        uint256 first = _swapGas(eKey);
        uint256 plainLater = _swapGas(plainKey);
        uint256 later = _swapGas(eKey);
        emit log_named_uint("swap, pool without a hook", plainFirst);
        emit log_named_uint("swap, pool without a hook, again", plainLater);
        emit log_named_uint("swap, protected pool, first in the block", first);
        emit log_named_uint("swap, protected pool, later in the block", later);
        emit log_named_uint("hook overhead, first swap of a block", first - plainFirst);
        emit log_named_uint("hook overhead, later swaps", later - plainLater);
        assertGt(first, plainFirst, "the memory write costs something");
        assertGt(later, plainLater, "the hook call costs something");
        assertLt(first - plainFirst, 60_000, "and stays a fraction of a swap");
    }

    function test_GasAddLiquidityVsHookless() public {
        // an admitted LP adding a base range: admission, band coverage, stacking and the value cap are checked
        vm.prank(curator);
        enforceHook.setVaultApproval(eId, address(lp), true);
        enforceHook.queueImplementation(address(lp).codehash);
        vm.warp(block.timestamp + 7 days + 1);
        oracle.update();
        vm.mockCall(address(factory), abi.encodeCall(IPoolFactory.isVault, (address(lp))), abi.encode(true));
        _nextBlock();
        Snapshot memory s = enforceHook.snapshot(eId);
        ModifyLiquidityParams memory p = ModifyLiquidityParams(s.bandLo - 10, s.bandHi + 10, 1e22, bytes32(uint256(7)));
        lp.modify(plainKey, p, "");
        uint256 plain = vm.lastCallGas().gasTotalUsed;
        p.salt = Salts.BASE;
        lp.modify(eKey, p, abi.encode(uint256(Action.REBASE)));
        uint256 hooked = vm.lastCallGas().gasTotalUsed;
        emit log_named_uint("add a base range, pool without a hook", plain);
        emit log_named_uint("add a base range, protected pool (all checks)", hooked);
        emit log_named_uint("hook overhead", hooked - plain);
        assertGt(hooked, plain);
    }
}
