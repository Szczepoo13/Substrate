// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {AbstractCallback} from "reactive-omni/base/AbstractCallback.sol";
import {IPayable} from "reactive-omni/interfaces/IPayable.sol";
import {INavOracle} from "../interfaces/INavOracle.sol";

/// @title ReactiveNavOracle (destination chain, e.g. Unichain Sepolia)
/// @notice INavOracle fed by Reactive Network callbacks carrying the origin chain's ERC-4626 NAV.
/// @dev Accepts calls only from the Reactive callback proxy AND carrying the expected callback sender: the address
///      of our SubstrateReactive on the Reactive Network, which the proxy injects as the first argument
///      (reactive-lib-omni). Applies the same time-based growth cap as NavOracle; timestamps are monotonic (older or
///      equal checkpoints are ignored). `update()` is a no-op: NAV arrives by callback.
contract ReactiveNavOracle is INavOracle, AbstractCallback {
    /// @notice Max relative growth per day, 1e18 = 100%.
    uint256 public immutable capPerDay;

    uint256 public rate;
    uint64 public lastUpdate;

    event CheckpointIgnored(uint256 rate, uint64 ts);

    /// @param callbackSender The SubstrateReactive contract allowed to send callbacks (its address is predicted from
    ///        the deployer's nonce on the Reactive Network; DeployReactive checks it before deploying).
    constructor(address callbackProxy, address callbackSender, uint256 initialRate, uint256 _capPerDay)
        payable
        AbstractCallback(IPayable(payable(callbackProxy)), callbackSender)
    {
        require(initialRate > 0, "rate");
        capPerDay = _capPerDay;
        rate = initialRate;
        lastUpdate = uint64(block.timestamp);
        emit NavCheckpoint(initialRate, false);
    }

    /// @notice NAV can only arrive via Reactive callbacks.
    function update() external {}

    /// @param sender Replaced by the callback proxy with the address of the reactive contract that requested it.
    function receiveRate(address sender, uint256 raw, uint64 ts)
        external
        onlyServiceProvider
        onlyCallbackSender(sender)
    {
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

    /// @notice Settles an outstanding callback debt from this contract's balance (callbacks stop while in debt).
    function coverDebt() external {
        _coverDebt();
    }
}
