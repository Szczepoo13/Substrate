// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {MandateFixture} from "../utils/MandateFixture.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC4626} from "@openzeppelin/contracts/interfaces/IERC4626.sol";
import {V4PoolManagerDeployer} from "hookmate/artifacts/V4PoolManager.sol";
import {MockUSDe} from "../../src/mocks/MockUSDe.sol";
import {MockSUSDe4626} from "../../src/mocks/MockSUSDe4626.sol";
import {Plan, Reason, Snapshot} from "../../src/libraries/MandateTypes.sol";

/// @notice Yield token sorts FIRST (currency0 = sUSDe): price = NAV, a discount is a LOWER tick.
contract OrientationPoolTest is MandateFixture {
    address constant U = address(uint160(0xF00000000000000000000000000000000000DA7E));
    address constant S = address(uint160(0x1000000000000000000000000000000000005005));

    function _deployInfra() internal override {
        pm = IPoolManager(V4PoolManagerDeployer.deploy(address(0x4444)));
        deployCodeTo("MockUSDe.sol:MockUSDe", U);
        deployCodeTo("MockSUSDe4626.sol:MockSUSDe4626", abi.encode(U), S);
        usde = IERC20(U); // "usde"/"susde" keep their roles; currency order is reversed
        susde = IERC20(S);
        MockUSDe(U).mint(address(this), 1_257_500e18);
        usde.approve(S, type(uint256).max);
        MockSUSDe4626(S).deposit(1_000_000e18, address(this));
        usde.transfer(S, 257_500e18);
    }

    function _fund(address to, uint256 a0, uint256 a1) internal override {
        // a0/a1 follow currency order: currency0 = sUSDe here
        uint256 backing = IERC4626(S).convertToAssets(a0);
        MockSUSDe4626(S).faucet(to, a0);
        MockUSDe(U).mint(S, backing);
        MockUSDe(U).mint(to, a1);
    }

    function _accrue(uint256 bps) internal override {
        MockUSDe(U).mint(S, IERC4626(S).totalAssets() * bps / 10_000);
    }

    function test_OrientationBothOrders_Pool() public {
        assertEq(Currency.unwrap(eKey.currency0), S, "yield token is currency0");
        assertFalse(enforceHook.yieldIsCurrency1(eId));
        Snapshot memory s = enforceHook.snapshot(eId);
        assertGt(s.navTick, 0, "price = NAV > 1");
        assertEq(s.navTick - s.bandLo, 30, "discount side is BELOW nav");
        assertGe(s.bandHi - s.navTick, 10);

        // a 20-tick discount push (down) then a same-block plan: INTRA_BLOCK, mirrored
        _nextBlock();
        _pushTo(eKey, s.tick - 20);
        Plan memory p = _containingPlan(eVault, 40);
        _expectRejected(eVault, Reason.INTRA_BLOCK);
        _setActive(eVault, p);

        // a normal plan in a calm block passes
        _pushTo(eKey, s.tick);
        _passTime(1 hours);
        oracle.update();
        _setActive(eVault, _containingPlan(eVault, 40));
        (, uint128 a) = eVault.positions();
        assertGt(a, 0);
    }
}
