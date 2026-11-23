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
///      which never reads the oracle, keeps working. `update()` never reverts because of the feed or the base (the
///      vault calls it before every move): every read is a low-level staticcall, every product is bounds-checked
///      before it is computed, and anything unusable is ignored, never stored (FeedIgnored says why): an answer <= 0, a
///      round time of 0 or in the future (e.g. milliseconds), an older round, a product outside [1e9, 1e27]. A new
///      value is stored when either factor has moved on, so a base that changes between feed rounds is not lost.
///      An optional growth cap (capPerDay > 0) limits how fast the stored rate may rise per day of real time.
contract FeedNavOracle is INavOracle {
    IPriceFeed public immutable feed;
    /// @notice optional second factor (address(0) = none): rate = base.rate() * feed price
    INavOracle public immutable base;
    /// @notice max relative growth per day, 1e18 = 100%; 0 = no cap (a market feed follows the market both ways)
    uint256 public immutable capPerDay;
    uint256 internal immutable feedScale;

    uint256 public rate;
    /// @notice the older of the feed's round time and the base's update time: what the hook judges freshness by
    uint64 public lastUpdate;
    /// @notice the feed round and base update behind `rate`, and when it was stored (for the growth cap)
    uint64 public feedTs;
    uint64 public baseTs;
    uint64 public storedAt;

    /// @notice why an update was not stored: 1 feed call failed or returned too little, 2 answer <= 0, 3 round time 0
    ///         or in the future, 4 an older round than the stored one, 5 product out of range, 6 base unreadable
    event FeedIgnored(uint8 why, int256 answer, uint256 updatedAt);

    uint256 internal constant MIN_RATE = 1e9; // = MandateLib.MIN_RATE
    uint256 internal constant MAX_RATE = 1e27; // = MandateLib.MAX_RATE

    struct Read {
        uint256 rate;
        uint64 feedTs;
        uint64 baseTs;
        int256 answer;
        uint256 updatedAt;
    }

    constructor(IPriceFeed _feed, INavOracle _base, uint256 _capPerDay) {
        require(address(_feed).code.length > 0, "feed");
        require(address(_base) == address(0) || address(_base).code.length > 0, "base");
        feed = _feed;
        base = _base;
        capPerDay = _capPerDay;
        feedScale = 10 ** uint256(_feed.decimals());
        (uint8 why, Read memory r) = _read();
        require(why == 0, "feed");
        _store(r, false);
    }

    /// @notice Permissionless; the vault calls it before every move. Never reverts because of the feed or the base.
    function update() external {
        if (address(base) != address(0)) {
            try base.update() {} catch {}
        }
        (uint8 why, Read memory r) = _read();
        if (why == 0 && r.feedTs < feedTs) why = 4;
        if (why != 0) {
            emit FeedIgnored(why, r.answer, r.updatedAt);
            return;
        }
        if (r.feedTs == feedTs && r.baseTs == baseTs) return; // neither factor has moved on
        bool capped;
        if (capPerDay > 0 && r.rate > rate) {
            uint256 elapsed = block.timestamp - storedAt;
            if (elapsed > 1 days) elapsed = 1 days;
            uint256 maxRate = rate * (1e18 + capPerDay * elapsed / 1 days) / 1e18;
            if (r.rate > maxRate) (r.rate, capped) = (maxRate, true);
        }
        _store(r, capped);
    }

    function _store(Read memory r, bool capped) internal {
        rate = r.rate;
        feedTs = r.feedTs;
        baseTs = r.baseTs;
        lastUpdate = r.feedTs < r.baseTs ? r.feedTs : r.baseTs;
        storedAt = uint64(block.timestamp);
        emit NavCheckpoint(r.rate, capped);
    }

    /// @return why 0 when `r` is usable, else the FeedIgnored code
    function _read() internal view returns (uint8 why, Read memory r) {
        (bool ok, bytes memory ret) = address(feed).staticcall(abi.encodeCall(IPriceFeed.latestRoundData, ()));
        if (!ok || ret.length < 160) return (1, r);
        // decoded as plain words: a misbehaving feed can't make the decode itself revert
        (, r.answer,, r.updatedAt,) = abi.decode(ret, (uint256, int256, uint256, uint256, uint256));
        if (r.answer <= 0) return (2, r);
        if (r.updatedAt == 0 || r.updatedAt > block.timestamp) return (3, r);
        uint256 a = uint256(r.answer);
        if (a > type(uint256).max / 1e18) return (5, r);
        uint256 price = a * 1e18 / feedScale;
        r.feedTs = uint64(r.updatedAt);
        r.baseTs = type(uint64).max; // no base: only the feed's round decides what's new and how fresh it is
        if (address(base) != address(0)) {
            (bool okR, bytes memory retR) = address(base).staticcall(abi.encodeCall(INavOracle.rate, ()));
            (bool okT, bytes memory retT) = address(base).staticcall(abi.encodeCall(INavOracle.lastUpdate, ()));
            if (!okR || !okT || retR.length < 32 || retT.length < 32) return (6, r);
            uint256 b = abi.decode(retR, (uint256));
            uint256 bts = abi.decode(retT, (uint256));
            if (b == 0 || price > type(uint256).max / b) return (5, r);
            price = b * price / 1e18;
            // a base stamped in the future counts as now; one past uint64 is unusable
            if (bts > type(uint64).max) return (6, r);
            r.baseTs = bts > block.timestamp ? uint64(block.timestamp) : uint64(bts);
        }
        if (price < MIN_RATE || price > MAX_RATE) return (5, r);
        r.rate = price;
    }
}
