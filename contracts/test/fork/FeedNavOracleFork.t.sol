// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ForkConfig} from "../utils/ForkConfig.sol";
import {FeedNavOracle, IPriceFeed} from "../../src/FeedNavOracle.sol";
import {INavOracle} from "../../src/interfaces/INavOracle.sol";
import {MockBase} from "../unit/FeedNavOracle.t.sol";

interface IWstETH {
    function stEthPerToken() external view returns (uint256);
}

/// @notice FeedNavOracle on a live push feed on a mainnet fork: the market stETH/ETH price (Chainlink's feed; RedStone
///         push feeds expose the same AggregatorV3 interface), alone and times Lido's staking rate, the reference a
///         wstETH/WETH mandate pool would want (study: docs, "A real exploit, replayed", the 0.3-0.4% stETH discount).
contract FeedNavOracleForkTest is ForkConfig {
    address internal constant STETH_ETH = 0x86392dC19c0b719886221c78AB11eb8Cf5c52812; // "STETH / ETH", 18 decimals
    address internal constant WSTETH = 0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0;

    function setUp() public {
        _fork();
    }

    function test_LiveFeedIsTheReference() public {
        FeedNavOracle o = new FeedNavOracle(IPriceFeed(STETH_ETH), INavOracle(address(0)), 0);
        (, int256 answer,, uint256 updatedAt,) = IPriceFeed(STETH_ETH).latestRoundData();
        assertEq(o.rate(), uint256(answer), "18-decimal feed, rate as is");
        assertEq(o.lastUpdate(), updatedAt, "as fresh as the feed");
        assertApproxEqRel(o.rate(), 1e18, 0.02e18, "stETH within 2% of ETH");
    }

    function test_StakingRateTimesMarketPrice() public {
        uint256 staking = IWstETH(WSTETH).stEthPerToken();
        FeedNavOracle o = new FeedNavOracle(IPriceFeed(STETH_ETH), new MockBase(staking, uint64(block.timestamp)), 0);
        (, int256 answer,,,) = IPriceFeed(STETH_ETH).latestRoundData();
        assertEq(o.rate(), staking * uint256(answer) / 1e18, "ETH per wstETH at the market's stETH price");
        assertLt(o.rate(), staking + 1, "a stETH discount lowers the reference under the staking rate");
    }
}
