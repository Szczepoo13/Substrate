// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ForkConfig} from "../utils/ForkConfig.sol";
import {FeedNavOracle, IPriceFeed} from "../../src/FeedNavOracle.sol";
import {INavOracle} from "../../src/interfaces/INavOracle.sol";
import {MockBase} from "../unit/FeedNavOracle.t.sol";

interface IWstETH {
    function stEthPerToken() external view returns (uint256);
}

/// @notice FeedNavOracle on live push feeds on a mainnet fork: RedStone's BTC feed next to Chainlink's, and the market
///         stETH/ETH price (Chainlink; RedStone push feeds expose the same interface), alone and times Lido's staking
///         rate: the reference a wstETH/WETH mandate pool would want (README, "A real exploit, replayed": with it, 4 of
///         70 ordinary moves of Gamma's wstETH/WETH vault are held instead of 20).
contract FeedNavOracleForkTest is ForkConfig {
    address internal constant STETH_ETH = 0x86392dC19c0b719886221c78AB11eb8Cf5c52812; // Chainlink "STETH / ETH", 18 decimals
    /// RedStone push feed "RedStone Price Feed for BTC" (8 decimals); the BTC/USD aggregator
    /// 0x4219aa1a99f3fe90c2acb97fcbc1204f6485b537 returns it from redstone() and Chainlink's from chainlink()
    address internal constant REDSTONE_BTC_USD = 0xAB7f623fb2F6fea6601D4350FA0E2290663C28Fc;
    address internal constant CHAINLINK_BTC_USD = 0xF4030086522a5bEEa4988F8cA5B36dbC97BeE88c;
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

    /// A live RedStone push feed through the same adapter, fresh at the fork block, agreeing with Chainlink's feed
    function test_LiveRedStoneFeedThroughTheSameAdapter() public {
        FeedNavOracle rs = new FeedNavOracle(IPriceFeed(REDSTONE_BTC_USD), INavOracle(address(0)), 0);
        FeedNavOracle cl = new FeedNavOracle(IPriceFeed(CHAINLINK_BTC_USD), INavOracle(address(0)), 0);
        (, int256 answer,, uint256 updatedAt,) = IPriceFeed(REDSTONE_BTC_USD).latestRoundData();
        assertEq(rs.rate(), uint256(answer) * 1e10, "8-decimal RedStone answer scaled to 1e18");
        assertEq(rs.lastUpdate(), updatedAt);
        assertLt(block.timestamp - updatedAt, 1 days, "the RedStone feed is live at the fork block");
        assertApproxEqRel(rs.rate(), cl.rate(), 0.01e18, "RedStone and Chainlink agree within 1%");
    }

    function test_StakingRateTimesMarketPrice() public {
        uint256 staking = IWstETH(WSTETH).stEthPerToken();
        FeedNavOracle o = new FeedNavOracle(IPriceFeed(STETH_ETH), new MockBase(staking, uint64(block.timestamp)), 0);
        (, int256 answer,,,) = IPriceFeed(STETH_ETH).latestRoundData();
        assertEq(o.rate(), staking * uint256(answer) / 1e18, "ETH per wstETH at the market's stETH price");
        assertLt(o.rate(), staking + 1, "a stETH discount lowers the reference under the staking rate");
    }
}
