// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ForkConfig} from "../utils/ForkConfig.sol";
import {FeedNavOracle, IPriceFeed} from "../../src/FeedNavOracle.sol";
import {INavOracle} from "../../src/interfaces/INavOracle.sol";
import {MockBase} from "../unit/FeedNavOracle.t.sol";
import {RedStoneAdapterFeed, IRedStoneMultiFeedAdapter} from "../../src/RedStoneAdapterFeed.sol";

interface IERC4626Lite {
    function convertToAssets(uint256) external view returns (uint256);
}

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
    /// RedStone's multi-feed adapter on Ethereum (getPriceFeedAdapter() of the BTC and USDe feeds)
    address internal constant REDSTONE_ADAPTER = 0xd72a6BA4a87DDB33e801b3f1c7750b2d0911fC6C;
    address internal constant REDSTONE_USDE = 0xbC5FBcf58CeAEa19D523aBc76515b9AEFb5cfd58; // "RedStone Price Feed for USDe"
    address internal constant SYRUP_USDC = 0x80ac24aA929eaF5013f6436cdA2a7ba190f5Cc0b; // Maple syrupUSDC, ERC-4626, 6 decimals
    uint256 internal constant SYRUP_FORK_BLOCK = 26_473_000; // 22.11.2026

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

    /// The shim reads exactly what RedStone's own feed contracts return, for two ids that have one
    function test_AdapterShimMatchesRedStoneFeedContracts() public {
        IRedStoneMultiFeedAdapter ad = IRedStoneMultiFeedAdapter(REDSTONE_ADAPTER);
        address[2] memory feeds = [REDSTONE_BTC_USD, REDSTONE_USDE];
        bytes32[2] memory ids = [bytes32("BTC"), bytes32("USDe")];
        for (uint256 i; i < 2; ++i) {
            (, int256 a1,, uint256 t1,) = IPriceFeed(feeds[i]).latestRoundData();
            (, int256 a2,, uint256 t2,) = new RedStoneAdapterFeed(ad, ids[i], 8).latestRoundData();
            assertEq(a2, a1, "same answer as RedStone's feed contract");
            assertEq(t2, t1, "same update time");
        }
    }

    /// A tokenized fund's NAV from RedStone (no public feed contract) as a pool's reference: Maple's syrupUSDC, which
    /// matches the vault's own on-chain convertToAssets
    function test_TokenizedFundNavFromRedStone() public {
        // RedStone added this id after the suite's pinned block (there the adapter answers "data feed not found"):
        // this test pins its own, later block
        vm.createSelectFork(vm.envOr("MAINNET_RPC_URL", string("https://eth.drpc.org")), SYRUP_FORK_BLOCK);
        RedStoneAdapterFeed f =
            new RedStoneAdapterFeed(IRedStoneMultiFeedAdapter(REDSTONE_ADAPTER), bytes32("syrupUSDC_FUNDAMENTAL"), 8);
        FeedNavOracle o = new FeedNavOracle(f, INavOracle(address(0)), 0);
        assertLt(block.timestamp - o.lastUpdate(), 1 days, "fresh at the fork block");
        uint256 onchain = IERC4626Lite(SYRUP_USDC).convertToAssets(1e6) * 1e12; // USDC per syrupUSDC, scaled to 1e18
        assertApproxEqRel(o.rate(), onchain, 0.001e18, "RedStone's NAV and the vault's own agree within 0.1%");
    }

    function test_StakingRateTimesMarketPrice() public {
        uint256 staking = IWstETH(WSTETH).stEthPerToken();
        FeedNavOracle o = new FeedNavOracle(IPriceFeed(STETH_ETH), new MockBase(staking, uint64(block.timestamp)), 0);
        (, int256 answer,,,) = IPriceFeed(STETH_ETH).latestRoundData();
        assertEq(o.rate(), staking * uint256(answer) / 1e18, "ETH per wstETH at the market's stETH price");
        assertLt(o.rate(), staking + 1, "a stETH discount lowers the reference under the staking rate");
    }
}
