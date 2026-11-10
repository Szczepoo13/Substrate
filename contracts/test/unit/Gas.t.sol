// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {LocalInfra} from "../utils/MandateFixture.sol";
import {Plan} from "../../src/libraries/MandateTypes.sol";

/// @notice Gas measurements for the README: `forge test --match-contract Gas -vv` (and `--gas-report`).
contract GasTest is LocalInfra {
    function test_GasBeforeSwapFirstVsLater() public {
        _nextBlock();
        uint256 g = gasleft();
        _swapExactIn(eKey, true, 100e18);
        uint256 first = g - gasleft();
        g = gasleft();
        _swapExactIn(eKey, true, 100e18);
        uint256 later = g - gasleft();
        emit log_named_uint("swap, first in block (memory write)", first);
        emit log_named_uint("swap, later in same block", later);
        emit log_named_uint("hook overhead of the first swap", first - later);
        assertGt(first, later);
    }

    function test_GasRebalance() public {
        _nextBlock();
        Plan memory p = _containingPlan(eVault, 40);
        vm.prank(allocator);
        uint256 g = gasleft();
        eVault.setActive(p);
        emit log_named_uint("setActive (pokes + add active, both hooks checks)", g - gasleft());
        vm.warp(block.timestamp + 5 hours);
        vm.roll(block.number + 1500);
        oracle.update();
        Plan memory q = _containingPlan(eVault, 44);
        vm.prank(allocator);
        g = gasleft();
        eVault.setActive(q);
        emit log_named_uint("setActive (remove old active + add new)", g - gasleft());
        vm.prank(lpOwner);
        g = gasleft();
        eVault.rebaseBase();
        emit log_named_uint("rebaseBase (remove both + add both)", g - gasleft());
        vm.prank(lpOwner);
        g = gasleft();
        eVault.withdraw(10_000);
        emit log_named_uint("withdraw 100% (owner exit, no checks)", g - gasleft());
    }
}
