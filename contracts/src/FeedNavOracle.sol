// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {INavOracle} from "./interfaces/INavOracle.sol";

/// @notice Chainlink-compatible price feed (RedStone push feeds expose the same interface).
interface IPriceFeed {
    function decimals() external view returns (uint8);
    function latestRoundData()
        external
        view
        returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound);
}

/// @notice Reference price for a mandate pool from a push price feed (RedStone, or Chainlink), optionally multiplied by
///         another reference: e.g. wstETH/WETH = Lido's staking rate (an `INavOracle` over stEthPerToken) x the market
///         stETH/ETH feed, so the band sits where the market prices stETH, not only where the staking rate is.
/// @dev The hook needs no change: it takes any INavOracle. `lastUpdate` is the feed's own update time (the older of the
///      two when there is a base), so a stale feed makes the hook refuse moves (ORACLE_STALE) while the owner's exit,
///      which never reads the oracle, keeps working. An answer <= 0 or a product outside [1e9, 1e27] is ignored, never
///      stored (as NavOracle does). An optional growth cap (capPerDay > 0) limits how fast the stored rate may rise.
contract FeedNavOracle is INavOracle {
    IPriceFeed public immutable feed;
    /// @notice optional second factor (address(0) = none): rate = base.rate() * feed price
    INavOracle public immutable base;
    /// @notice max relative growth per day, 1e18 = 100%; 0 = no cap (a market feed follows the market both ways)
    uint256 public immutable capPerDay;
    uint256 internal immutable feedScale;

    uint256 public rate;
    uint64 public lastUpdate;

    /// @notice the feed returned something unusable (answer <= 0, or a product outside the range the hook accepts)
    event NavIgnored(uint256 raw);

    uint256 internal constant MIN_RATE = 1e9; // = MandateLib.MIN_RATE
    uint256 internal constant MAX_RATE = 1e27; // = MandateLib.MAX_RATE

    constructor(IPriceFeed _feed, INavOracle _base, uint256 _capPerDay) {
        feed = _feed;
        base = _base;
        capPerDay = _capPerDay;
        feedScale = 10 ** uint256(_feed.decimals());
        (bool ok, uint256 r, uint64 ts) = _read();
        require(ok, "feed");
        rate = r;
        lastUpdate = ts;
        emit NavCheckpoint(r, false);
    }

    /// @notice Permissionless; the vault calls it before every move. Never reverts because of the feed.
    function update() external {
        if (address(base) != address(0)) {
            try base.update() {} catch {}
        }
        (bool ok, uint256 raw, uint64 ts) = _read();
        if (!ok) {
            emit NavIgnored(raw);
            return;
        }
        if (ts <= lastUpdate) return; // nothing new from the feed (or an older round): keep what we have
        bool capped;
        if (capPerDay > 0) {
            uint256 elapsed = ts - lastUpdate;
            if (elapsed > 1 days) elapsed = 1 days;
            uint256 maxRate = rate * (1e18 + capPerDay * elapsed / 1 days) / 1e18;
            if (raw > maxRate) (raw, capped) = (maxRate, true);
        }
        rate = raw;
        lastUpdate = ts;
        emit NavCheckpoint(raw, capped);
    }

    function _read() internal view returns (bool ok, uint256 r, uint64 ts) {
        try feed.latestRoundData() returns (uint80, int256 answer, uint256, uint256 updatedAt, uint80) {
            if (answer <= 0 || updatedAt == 0) return (false, 0, 0);
            r = uint256(answer) * 1e18 / feedScale;
            ts = uint64(updatedAt);
        } catch {
            return (false, 0, 0);
        }
        if (address(base) != address(0)) {
            uint256 b = base.rate();
            uint64 bts = base.lastUpdate();
            r = b * r / 1e18;
            if (bts < ts) ts = bts; // as fresh as the older of the two
        }
        ok = r >= MIN_RATE && r <= MAX_RATE;
    }
}
