// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {AbstractCallback} from "reactive-lib/abstract-base/AbstractCallback.sol";
import {INavOracle} from "../interfaces/INavOracle.sol";

/// @title ReactiveNavOracle (destination chain, e.g. Unichain Sepolia)
/// @notice INavOracle fed by Reactive Network callbacks carrying the origin chain's ERC-4626 NAV.
/// @dev Accepts calls only from the Reactive callback proxy AND with the expected RVM id (the deployer, which must
///      also deploy the reactive contract). Applies the same time-based growth cap as NavOracle; timestamps are
///      monotonic (older or equal checkpoints are ignored). `update()` is a no-op: NAV arrives by callback.
contract ReactiveNavOracle is INavOracle, AbstractCallback {
    /// @notice Max relative growth per day, 1e18 = 100%.
    uint256 public immutable capPerDay;

    uint256 public rate;
    uint64 public lastUpdate;

    event CheckpointIgnored(uint256 rate, uint64 ts);

    constructor(address callbackProxy, uint256 initialRate, uint256 _capPerDay)
        payable
        AbstractCallback(callbackProxy)
    {
        require(initialRate > 0, "rate");
        capPerDay = _capPerDay;
        rate = initialRate;
        lastUpdate = uint64(block.timestamp);
        emit NavCheckpoint(initialRate, false);
    }

    /// @notice NAV can only arrive via Reactive callbacks.
    function update() external {}

    /// @param rvm Replaced by Reactive Network with the RVM id of the sending reactive contract.
    function receiveRate(address rvm, uint256 raw, uint64 ts) external authorizedSenderOnly rvmIdOnly(rvm) {
        if (ts > block.timestamp) ts = uint64(block.timestamp); // never trust a future clock
        if (ts <= lastUpdate || raw < 1e9 || raw > 1e27) {
            emit CheckpointIgnored(raw, ts);
            return;
        }
        uint256 elapsed = ts - lastUpdate;
        if (elapsed > 1 days) elapsed = 1 days;
        uint256 maxRate = rate * (1e18 + capPerDay * elapsed / 1 days) / 1e18;
        bool capped = raw > maxRate;
        rate = capped ? maxRate : raw;
        lastUpdate = ts;
        emit NavCheckpoint(rate, capped);
    }
}
