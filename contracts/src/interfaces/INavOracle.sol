// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @notice Fair value of a yield token (asset per 1e18 yield token), with a time-based growth cap.
interface INavOracle {
    event NavCheckpoint(uint256 rate, bool capped);

    /// @notice Permissionless. Never reverts because of the cap, it just caps.
    function update() external;

    /// @notice Asset per 1e18 yield token.
    function rate() external view returns (uint256);

    function lastUpdate() external view returns (uint64);
}
