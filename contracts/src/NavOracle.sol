// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC4626} from "@openzeppelin/contracts/interfaces/IERC4626.sol";
import {INavOracle} from "./interfaces/INavOracle.sol";

/// @notice NAV of an ERC-4626 yield token with a time-based growth cap.
/// @dev A donation to the vault raises convertToAssets instantly; the cap makes that useless for moving the band.
///      accepted = min(raw, lastRate * (1 + capPerDay * min(elapsed, 1 day) / 1 day)). A falling rate is accepted as-is.
contract NavOracle is INavOracle {
    IERC4626 public immutable yieldToken;
    /// @notice Max relative growth per day, 1e18 = 100%.
    uint256 public immutable capPerDay;

    uint256 public rate;
    uint64 public lastUpdate;

    constructor(IERC4626 _yieldToken, uint256 _capPerDay) {
        yieldToken = _yieldToken;
        capPerDay = _capPerDay;
        rate = _yieldToken.convertToAssets(1e18);
        lastUpdate = uint64(block.timestamp);
        emit NavCheckpoint(rate, false);
    }

    function update() external {
        uint256 raw = yieldToken.convertToAssets(1e18);
        uint256 elapsed = block.timestamp - lastUpdate;
        if (elapsed > 1 days) elapsed = 1 days;
        uint256 maxRate = rate * (1e18 + capPerDay * elapsed / 1 days) / 1e18;
        bool capped = raw > maxRate;
        rate = capped ? maxRate : raw;
        lastUpdate = uint64(block.timestamp);
        emit NavCheckpoint(rate, capped);
    }
}
