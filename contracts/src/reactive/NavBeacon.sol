// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC4626} from "@openzeppelin/contracts/interfaces/IERC4626.sol";

/// @title NavBeacon (origin chain, e.g. Ethereum Sepolia)
/// @notice Publishes the ERC-4626 NAV as an event. Reactive Network relays it to the pool chain.
contract NavBeacon {
    event NavPosted(uint256 rate, uint64 ts);

    IERC4626 public immutable yieldToken;

    constructor(IERC4626 _yieldToken) {
        yieldToken = _yieldToken;
    }

    /// @notice Permissionless: anyone (a keeper, a cron, the demo) can post the current NAV.
    function poke() external returns (uint256 rate) {
        rate = yieldToken.convertToAssets(1e18);
        emit NavPosted(rate, uint64(block.timestamp));
    }
}
