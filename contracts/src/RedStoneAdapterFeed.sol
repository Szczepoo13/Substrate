// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPriceFeed} from "./FeedNavOracle.sol";

/// @notice RedStone's on-chain multi-feed adapter (push model): one contract per chain holds every data feed's last value.
interface IRedStoneMultiFeedAdapter {
    function getLastUpdateDetails(bytes32 dataFeedId)
        external
        view
        returns (uint256 lastDataTimestamp, uint256 lastBlockTimestamp, uint256 lastValue);
}

/// @notice A RedStone data feed read straight from RedStone's multi-feed adapter by its data feed id, behind the
///         Chainlink-style interface FeedNavOracle reads. For the ids the adapter carries without a public feed
///         contract, e.g. tokenized funds' NAV (`syrupUSDC_FUNDAMENTAL`, `ACRED_FUNDAMENTAL`, `BUIDL_FUNDAMENTAL`).
/// @dev Not an oracle of our own: the same read as RedStone's feed contracts (answer = the adapter's last value,
///      updatedAt = the block time of its last update; checked equal on a mainnet fork). The adapter's relayers keep
///      it updated; how often (deviation, heartbeat) is RedStone's setting per id, so the mandate's maxOracleAge has
///      to exceed that heartbeat. A value that doesn't fit an int256 reverts, which FeedNavOracle treats as no data.
contract RedStoneAdapterFeed is IPriceFeed {
    IRedStoneMultiFeedAdapter public immutable adapter;
    bytes32 public immutable dataFeedId;
    uint8 public immutable decimals;

    constructor(IRedStoneMultiFeedAdapter _adapter, bytes32 _dataFeedId, uint8 _decimals) {
        adapter = _adapter;
        dataFeedId = _dataFeedId;
        decimals = _decimals;
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        (, uint256 blockTs, uint256 value) = adapter.getLastUpdateDetails(dataFeedId);
        require(value <= uint256(type(int256).max), "value");
        return (1, int256(value), blockTs, blockTs, 1);
    }
}
