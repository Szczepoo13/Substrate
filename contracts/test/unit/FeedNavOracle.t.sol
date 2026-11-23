// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {LocalInfra} from "../utils/MandateFixture.sol";
import {FeedNavOracle, IPriceFeed} from "../../src/FeedNavOracle.sol";
import {RedStoneAdapterFeed, IRedStoneMultiFeedAdapter} from "../../src/RedStoneAdapterFeed.sol";
import {INavOracle} from "../../src/interfaces/INavOracle.sol";
import {MockERC20Plain} from "../../src/mocks/MockERC20Plain.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";

/// a Chainlink / RedStone push feed whose answer and update time the test sets
contract MockFeed is IPriceFeed {
    uint8 public immutable decimals;
    int256 public answer;
    uint256 public updatedAt;
    bool public broken;

    constructor(uint8 d, int256 a, uint256 t) {
        decimals = d;
        (answer, updatedAt) = (a, t);
    }

    function set(int256 a, uint256 t) external {
        (answer, updatedAt) = (a, t);
    }

    function breakIt() external {
        broken = true;
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        require(!broken, "feed down");
        return (1, answer, updatedAt, updatedAt, 1);
    }
}

/// RedStone's multi-feed adapter, one value per data feed id
contract MockRedStoneAdapter is IRedStoneMultiFeedAdapter {
    mapping(bytes32 => uint256) public value;
    mapping(bytes32 => uint256) public at;

    function set(bytes32 id, uint256 v, uint256 t) external {
        (value[id], at[id]) = (v, t);
    }

    function getLastUpdateDetails(bytes32 id) external view returns (uint256, uint256, uint256) {
        return (at[id] * 1000, at[id], value[id]);
    }
}

/// a feed that answers latestRoundData with too few bytes
contract ShortFeed {
    fallback() external {
        assembly {
            mstore(0, 1)
            return(0, 32)
        }
    }
}

/// a base reference (e.g. a staking rate) with a settable rate
contract MockBase is INavOracle {
    uint256 public rate;
    uint64 public lastUpdate;

    constructor(uint256 r, uint64 t) {
        (rate, lastUpdate) = (r, t);
    }

    function set(uint256 r, uint64 t) external {
        (rate, lastUpdate) = (r, t);
    }

    function update() external {}
}

/// @notice FeedNavOracle: a RedStone / Chainlink push feed as a mandate pool's reference price, no hook change.
contract FeedNavOracleTest is LocalInfra {
    using PoolIdLibrary for PoolKey;

    function test_FeedPriceIsTheRate() public {
        MockFeed f = new MockFeed(8, 1.0005e8, block.timestamp);
        FeedNavOracle o = new FeedNavOracle(f, INavOracle(address(0)), 0);
        assertEq(o.rate(), 1.0005e18, "8-decimal answer scaled to 1e18");
        assertEq(o.lastUpdate(), block.timestamp, "as fresh as the feed");
        vm.warp(block.timestamp + 60);
        f.set(0.999e8, block.timestamp);
        o.update();
        assertEq(o.rate(), 0.999e18, "a market feed follows the market down too");
    }

    /// wstETH/WETH: the staking rate x the market stETH/ETH price
    function test_BaseTimesFeed() public {
        MockBase b = new MockBase(1.15e18, uint64(block.timestamp));
        MockFeed f = new MockFeed(18, 0.9965e18, block.timestamp - 100);
        FeedNavOracle o = new FeedNavOracle(f, b, 0);
        assertEq(o.rate(), uint256(1.15e18) * 0.9965e18 / 1e18, "rate = base x feed");
        assertEq(o.lastUpdate(), block.timestamp - 100, "as fresh as the older of the two");
    }

    function test_UnusableAnswersAreIgnoredNeverStored() public {
        MockFeed f = new MockFeed(8, 1e8, block.timestamp);
        FeedNavOracle o = new FeedNavOracle(f, INavOracle(address(0)), 0);
        vm.warp(block.timestamp + 60);
        f.set(0, block.timestamp);
        o.update();
        assertEq(o.rate(), 1e18, "a zero answer is ignored");
        f.set(-5, block.timestamp);
        vm.expectEmit(address(o));
        emit FeedNavOracle.FeedIgnored(2, -5, block.timestamp); // said why: an answer <= 0
        o.update();
        assertEq(o.rate(), 1e18, "a negative answer is ignored");
        f.set(1e20, block.timestamp); // 1e12 per unit: no overflow, but past the 1e27 the hook accepts
        vm.expectEmit(address(o));
        emit FeedNavOracle.FeedIgnored(5, 1e20, block.timestamp);
        o.update();
        assertEq(o.rate(), 1e18, "a product out of range is ignored");
        f.breakIt();
        o.update(); // a reverting feed doesn't revert the caller (the vault calls update before every move)
        assertEq(o.rate(), 1e18);
    }

    /// update() never reverts because of the feed: absurd values, future rounds, short replies are ignored
    function test_UpdateNeverRevertsOnAWeirdFeed() public {
        MockFeed f = new MockFeed(8, 1e8, block.timestamp);
        FeedNavOracle o = new FeedNavOracle(f, INavOracle(address(0)), 0);
        vm.warp(block.timestamp + 60);
        f.set(1e60, block.timestamp); // answer * 1e18 would overflow
        o.update();
        assertEq(o.rate(), 1e18, "an overflowing answer is ignored, not a revert");
        f.set(2e8, block.timestamp + 1 days); // a round "from the future" (e.g. milliseconds)
        o.update();
        assertEq(o.rate(), 1e18, "a future round is ignored");
        assertEq(o.lastUpdate(), block.timestamp - 60, "and doesn't make the oracle fresh forever");
        f.set(2e8, block.timestamp - 3600); // older than the stored round
        o.update();
        assertEq(o.rate(), 1e18, "an older round is ignored");
        ShortFeed sf = new ShortFeed();
        FeedNavOracle o2 = new FeedNavOracle(f, INavOracle(address(0)), 0); // built on a good feed
        vm.etch(address(f), address(sf).code); // ...that then starts answering with too few bytes
        o2.update();
        assertGt(o2.rate(), 0);
    }

    /// a base that moves between two rounds of the feed is not lost (Lido's daily rebase vs a 24 h feed heartbeat)
    function test_BaseMovesBetweenFeedRounds() public {
        MockBase b = new MockBase(1.15e18, uint64(block.timestamp));
        MockFeed f = new MockFeed(18, 0.999e18, block.timestamp);
        FeedNavOracle o = new FeedNavOracle(f, b, 0);
        vm.warp(block.timestamp + 1 hours);
        b.set(1.1502e18, uint64(block.timestamp)); // the staking rate moves, the feed doesn't
        o.update();
        assertEq(o.rate(), uint256(1.1502e18) * 0.999e18 / 1e18, "the new base is stored");
        assertEq(o.lastUpdate(), block.timestamp - 1 hours, "still as fresh as the older factor (the feed)");
    }

    function test_OptionalGrowthCap() public {
        MockFeed f = new MockFeed(18, 1e18, block.timestamp);
        FeedNavOracle o = new FeedNavOracle(f, INavOracle(address(0)), 1e15); // 0.1% a day
        vm.warp(block.timestamp + 1 days);
        f.set(1.05e18, block.timestamp);
        o.update();
        assertEq(o.rate(), 1.001e18, "a 5% jump is let in at 0.1% a day");
    }

    /// RedStone's adapter read by id (a tokenized fund's NAV, 8 decimals) through the shim, then FeedNavOracle
    function test_RedStoneAdapterById() public {
        MockRedStoneAdapter ad = new MockRedStoneAdapter();
        bytes32 id = bytes32("syrupUSDC_FUNDAMENTAL");
        ad.set(id, 1.19444889e8, block.timestamp - 300);
        RedStoneAdapterFeed f = new RedStoneAdapterFeed(ad, id, 8);
        (, int256 answer,, uint256 updatedAt,) = f.latestRoundData();
        assertEq(answer, 1.19444889e8);
        assertEq(updatedAt, block.timestamp - 300, "the block time of the adapter's last update");
        FeedNavOracle o = new FeedNavOracle(f, INavOracle(address(0)), 0);
        assertEq(o.rate(), 1.19444889e18, "the fund's NAV as the pool's reference");
        ad.set(id, uint256(type(int256).max) + 1, block.timestamp);
        vm.expectRevert(bytes("value"));
        f.latestRoundData();
        vm.warp(block.timestamp + 60);
        o.update(); // a reverting read is no data, never a revert for the vault
        assertEq(o.rate(), 1.19444889e18);
    }

    /// The real hook, unchanged, on a new pool whose reference is the feed: the band sits on the feed's price, and a
    /// feed older than the mandate's maxOracleAge makes it stale (the hook then refuses moves; exits never read it).
    function test_HookUsesTheFeedUnchanged() public {
        MockERC20Plain asset = new MockERC20Plain("Wrapped Ether", "WETH");
        MockERC20Plain lst = new MockERC20Plain("Wrapped staked ETH", "wstETH");
        factory.setToken(address(asset), true);
        factory.setToken(address(lst), true);
        MockFeed f = new MockFeed(18, 1.15e18, block.timestamp); // ETH per wstETH, market
        FeedNavOracle o = new FeedNavOracle(f, INavOracle(address(0)), 0);
        vm.prank(curator);
        (PoolKey memory k,) = factory.createMandatePool(address(asset), address(lst), demoMandate(), o);
        PoolId id = k.toId();

        (int24 lo, int24 hi, int24 nav, bool fresh) = enforceHook.bandOf(id);
        assertTrue(fresh);
        assertGt(hi, lo);
        assertTrue(nav >= lo && nav < hi, "the band is built around the feed's price");
        // ~1398 ticks = ln(1.15)/ln(1.0001), on whichever side the token order puts it
        assertApproxEqAbs(nav < 0 ? -nav : nav, int24(1398), 1);

        vm.warp(block.timestamp + 2 days); // the feed stops updating
        (,,, fresh) = enforceHook.bandOf(id);
        assertFalse(fresh, "a feed older than maxOracleAge is stale: the hook fails closed for allocator moves");
    }
}
