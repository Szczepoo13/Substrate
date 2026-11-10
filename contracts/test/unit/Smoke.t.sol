// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {LocalInfra} from "../utils/MandateFixture.sol";
import {Plan, Snapshot} from "../../src/libraries/MandateTypes.sol";

contract SmokeTest is LocalInfra {
    function test_Smoke() public {
        Snapshot memory s = enforceHook.snapshot(eId);
        emit log_named_int("tick", s.tick);
        emit log_named_int("nav", s.navTick);
        emit log_named_int("bandLo", s.bandLo);
        emit log_named_int("bandHi", s.bandHi);
        (uint128 b, uint128 a) = eVault.positions();
        emit log_named_uint("baseLiq", b);
        assertGt(b, 0);
        assertEq(a, 0);
        _nextBlock();
        Plan memory p = _containingPlan(eVault, 40);
        _setActive(eVault, p);
        (, a) = eVault.positions();
        assertEq(a, p.liquidity);
        _swapExactIn(eKey, true, 1000e18);
    }
}
