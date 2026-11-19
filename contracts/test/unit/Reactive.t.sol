// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Vm} from "forge-std/Test.sol";
import {LocalInfra} from "../utils/MandateFixture.sol";
import {IReactive} from "reactive-omni/interfaces/IReactive.sol";
import {AbstractPayer} from "reactive-omni/base/AbstractPayer.sol";
import {AbstractCallback} from "reactive-omni/base/AbstractCallback.sol";
import {MockReactiveSystem} from "../utils/MockReactiveSystem.sol";
import {ReactiveNavOracle} from "../../src/reactive/ReactiveNavOracle.sol";
import {RebaseTrigger} from "../../src/reactive/RebaseTrigger.sol";
import {SubstrateReactive} from "../../src/reactive/SubstrateReactive.sol";
import {NavBeacon} from "../../src/reactive/NavBeacon.sol";
import {INavOracle} from "../../src/interfaces/INavOracle.sol";
import {IPoolFactory} from "../../src/interfaces/IPoolFactory.sol";
import {IMandateVault} from "../../src/interfaces/IMandateVault.sol";
import {MandateLib} from "../../src/libraries/MandateLib.sol";
import {IERC4626} from "@openzeppelin/contracts/interfaces/IERC4626.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";

/// @notice Reactive add-on: receiver auth, react() logic, and the full flow against a real vault.
/// @dev reactive-lib-omni: the system contract (0x8888…8888) holds the subscriptions, calls react() and takes
///      callback requests; here a MockReactiveSystem is etched there. The callback proxy injects the address of the
///      reactive contract that requested the callback, and the receivers accept only that address.
contract ReactiveTest is LocalInfra {
    address constant SYSTEM = 0x8888888888888888888888888888888888888888;
    address proxy = makeAddr("callbackProxy");
    ReactiveNavOracle rOracle;
    RebaseTrigger trig;
    SubstrateReactive rc;
    NavBeacon beacon;
    uint256 constant ORIGIN = 11155111;
    uint256 constant DEST = 1301;

    function setUp() public override {
        super.setUp();
        vm.etch(SYSTEM, address(new MockReactiveSystem()).code);
        // the receivers are deployed first and bound to the reactive contract's address, predicted from the
        // deployer's nonce (the deploy scripts do the same across chains): receivers, beacon, then the RC
        address predicted = vm.computeCreateAddress(address(this), vm.getNonce(address(this)) + 3);
        rOracle = new ReactiveNavOracle(proxy, predicted, oracle.rate(), 1e15);
        trig = new RebaseTrigger(proxy, predicted, IPoolFactory(address(factory)));
        beacon = new NavBeacon(IERC4626(address(susde)));
        address[] memory vs = new address[](1);
        vs[0] = address(eVault);
        rc = new SubstrateReactive(
            SubstrateReactive.Config({
                originChainId: ORIGIN,
                destChainId: DEST,
                beacon: address(beacon),
                poolManager: address(pm),
                poolId: PoolId.unwrap(eId),
                navReceiver: address(rOracle),
                trigger: address(trig),
                maxPublicRebaseNavBps: 5,
                yieldIsCurrency1: true,
                debounceBlocks: 10,
                initialRate: oracle.rate(),
                initialRateTs: uint64(block.timestamp),
                capPerDay: 1e15
            }),
            vs
        );
        assertEq(address(rc), predicted, "receivers bound to the reactive contract");
    }

    /// @dev the same config setUp uses
    function _cfg() internal view returns (SubstrateReactive.Config memory) {
        return SubstrateReactive.Config({
            originChainId: ORIGIN,
            destChainId: DEST,
            beacon: address(beacon),
            poolManager: address(pm),
            poolId: PoolId.unwrap(eId),
            navReceiver: address(rOracle),
            trigger: address(trig),
            maxPublicRebaseNavBps: 5,
            yieldIsCurrency1: true,
            debounceBlocks: 10,
            initialRate: oracle.rate(),
            initialRateTs: uint64(block.timestamp),
            capPerDay: 1e15
        });
    }

    // ------------------------------------------------------------ subscriptions

    /// The constructor subscribes through the CURRENT system contract (0x8888…): NavPosted on the origin beacon,
    /// the pool's Swaps on the destination PoolManager, and BaseRebased of each watched vault.
    function test_SubscribesThroughSystemContract() public {
        address[] memory vs = new address[](2);
        vs[0] = address(eVault);
        vs[1] = address(sVault);
        vm.recordLogs();
        SubstrateReactive c = new SubstrateReactive(_cfg(), vs);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 n;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != SYSTEM || logs[i].topics[0] != MockReactiveSystem.Subscribed.selector) continue;
            assertEq(address(uint160(uint256(logs[i].topics[1]))), address(c), "subscriber");
            (uint256 chainId, address target, uint256 t0, uint256 t1,,) =
                abi.decode(logs[i].data, (uint256, address, uint256, uint256, uint256, uint256));
            if (n == 0) {
                assertEq(chainId, ORIGIN);
                assertEq(target, address(beacon));
                assertEq(t0, c.NAV_POSTED_TOPIC());
            } else if (n == 1) {
                assertEq(chainId, DEST);
                assertEq(target, address(pm));
                assertEq(t0, c.SWAP_TOPIC());
                assertEq(t1, uint256(PoolId.unwrap(eId)), "only this pool's swaps");
            } else {
                assertEq(chainId, DEST);
                assertEq(target, vs[n - 2]);
                assertEq(t0, c.BASE_REBASED_TOPIC());
            }
            ++n;
        }
        assertEq(n, 2 + vs.length, "one subscription per flow + one per vault");
    }

    // ------------------------------------------------------------ receivers

    function test_ReactiveReceiverAuth() public {
        uint256 r0 = rOracle.rate();
        address other = makeAddr("otherReactiveContract");
        // not the proxy (even with the right sender in the payload)
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, address(this), proxy));
        rOracle.receiveRate(address(rc), r0 + 1, uint64(block.timestamp));
        // the proxy, but a callback requested by another reactive contract
        vm.prank(proxy);
        vm.expectRevert(abi.encodeWithSelector(AbstractCallback.CallbackNotAuthorized.selector, other, address(rc)));
        rOracle.receiveRate(other, r0 + 1, uint64(block.timestamp));
        // trigger: same two checks
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, address(this), proxy));
        trig.trigger(address(rc), address(eVault));
        vm.prank(proxy);
        vm.expectRevert(abi.encodeWithSelector(AbstractCallback.CallbackNotAuthorized.selector, other, address(rc)));
        trig.trigger(other, address(eVault));

        // correct proxy + sender: accepted, growth-capped by elapsed time
        vm.warp(block.timestamp + 12 hours);
        vm.prank(proxy);
        rOracle.receiveRate(address(rc), r0 * 2, uint64(block.timestamp));
        assertEq(rOracle.rate(), r0 * (1e18 + 1e15 * 12 hours / 1 days) / 1e18, "capped");
        // older / equal timestamps are ignored (monotonic)
        uint256 r1 = rOracle.rate();
        vm.prank(proxy);
        rOracle.receiveRate(address(rc), r0 / 2, uint64(block.timestamp - 1));
        assertEq(rOracle.rate(), r1);
        // a future timestamp is clamped to now, a falling rate is accepted as-is
        vm.warp(block.timestamp + 1);
        vm.prank(proxy);
        rOracle.receiveRate(address(rc), r0 - 1, uint64(block.timestamp + 1 days));
        assertEq(rOracle.rate(), r0 - 1);
        assertEq(rOracle.lastUpdate(), block.timestamp);
        rOracle.update(); // no-op
        assertEq(rOracle.rate(), r0 - 1);
    }

    function test_TriggerIgnoresNonVaults() public {
        vm.recordLogs();
        vm.prank(proxy);
        trig.trigger(address(rc), stranger);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(logs.length, 1);
        assertEq(logs[0].topics[0], RebaseTrigger.Triggered.selector);
    }

    /// coverDebt() settles exactly the debt the service provider reports, from the contract's own balance:
    /// the reactive contract pays the system contract, each receiver pays its callback proxy.
    function test_CoverDebtPaysTheProvider() public {
        vm.etch(proxy, address(new MockReactiveSystem()).code); // the callback proxy reports and collects debt too
        address payable[3] memory payers = [payable(address(rc)), payable(address(rOracle)), payable(address(trig))];
        address[3] memory providers = [SYSTEM, proxy, proxy];
        for (uint256 i; i < 3; ++i) {
            vm.deal(payers[i], 1 ether);
            MockReactiveSystem(payable(providers[i])).setDebt(payers[i], 0.1 ether);
            uint256 before = providers[i].balance;
            if (i == 0) rc.coverDebt();
            else if (i == 1) rOracle.coverDebt();
            else trig.coverDebt();
            assertEq(providers[i].balance - before, 0.1 ether, "paid the provider");
            assertEq(payers[i].balance, 0.9 ether, "from its own balance");
            assertEq(MockReactiveSystem(payable(providers[i])).debt(payers[i]), 0, "debt settled");
        }
        // more debt than balance: refuses instead of paying part
        MockReactiveSystem(payable(SYSTEM)).setDebt(address(rc), 2 ether);
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.InsufficientFunds.selector, 2 ether, 0.9 ether));
        rc.coverDebt();
    }

    // ------------------------------------------------------------ react()

    function _log(uint256 chain, address c, uint256 t0, uint256 t1, bytes memory data, uint256 blk)
        internal
        pure
        returns (IReactive.LogRecord memory l)
    {
        l.chainId = chain;
        l.contractAddress = c;
        l.topic0 = t0;
        l.topic1 = t1;
        l.data = data;
        l.blockNumber = blk;
    }

    /// @dev the system contract is the only caller of react()
    function _react(IReactive.LogRecord memory l) internal {
        vm.prank(SYSTEM);
        rc.react(l);
    }

    function _swapLog(int24 tick, uint256 blk) internal view returns (IReactive.LogRecord memory) {
        return _log(
            DEST,
            address(pm),
            rc.SWAP_TOPIC(),
            uint256(PoolId.unwrap(eId)),
            abi.encode(int128(0), int128(0), uint160(0), uint128(0), tick, uint24(100)),
            blk
        );
    }

    function _callbacks() internal returns (Vm.Log[] memory out, uint256 n) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        out = new Vm.Log[](logs.length);
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == SYSTEM && logs[i].topics[0] == MockReactiveSystem.CallbackRequested.selector) {
                out[n++] = logs[i];
            }
        }
    }

    function test_ReactRelaysNav() public {
        uint256 rate = oracle.rate() + 1e12;
        uint64 ts = uint64(block.timestamp + 1 days);
        vm.recordLogs();
        _react(_log(ORIGIN, address(beacon), rc.NAV_POSTED_TOPIC(), 0, abi.encode(rate, ts), 1));
        (Vm.Log[] memory cbs, uint256 n) = _callbacks();
        assertEq(n, 1);
        assertEq(uint256(cbs[0].topics[1]), DEST, "destination chain");
        assertEq(address(uint160(uint256(cbs[0].topics[2]))), address(rOracle));
        bytes memory payload = abi.decode(cbs[0].data, (bytes));
        assertEq(payload, abi.encodeWithSignature("receiveRate(address,uint256,uint64)", address(0), rate, ts));
        assertEq(rc.lastRate(), rate, "small growth after a day: accepted as-is");

        // a NavPosted from another contract or chain is ignored
        vm.recordLogs();
        _react(_log(ORIGIN, stranger, rc.NAV_POSTED_TOPIC(), 0, abi.encode(rate, ts + 1), 2));
        _react(_log(DEST, address(beacon), rc.NAV_POSTED_TOPIC(), 0, abi.encode(rate, ts + 1), 2));
        (, n) = _callbacks();
        assertEq(n, 0);
    }

    /// Judge-probe finding: NavBeacon.poke is open, and every NavPosted used to request a paid callback, even a
    /// repeated or broken one the oracle then ignores. A post the oracle would ignore requests nothing and
    /// doesn't move the contract's clock (which also kept its NAV in step with the oracle's).
    function test_ReactIgnoresPostsTheOracleWouldIgnore() public {
        uint64 ts = uint64(block.timestamp + 1 hours);
        uint256 rate = rc.lastRate() + 1e12;
        _react(_log(ORIGIN, address(beacon), rc.NAV_POSTED_TOPIC(), 0, abi.encode(rate, ts), 1));
        uint64 clock = rc.lastRateTs();
        uint256 kept = rc.lastRate();

        vm.recordLogs();
        _react(_log(ORIGIN, address(beacon), rc.NAV_POSTED_TOPIC(), 0, abi.encode(rate, ts), 2)); // the same post again
        _react(_log(ORIGIN, address(beacon), rc.NAV_POSTED_TOPIC(), 0, abi.encode(rate, ts - 1), 3)); // an older one
        _react(_log(ORIGIN, address(beacon), rc.NAV_POSTED_TOPIC(), 0, abi.encode(uint256(0), ts + 1), 4)); // a broken rate
        _react(_log(ORIGIN, address(beacon), rc.NAV_POSTED_TOPIC(), 0, abi.encode(uint256(1e28), ts + 2), 5));
        (, uint256 n) = _callbacks();
        assertEq(n, 0, "no paid callback for a post the oracle ignores");
        assertEq(rc.lastRateTs(), clock, "clock unchanged");
        assertEq(rc.lastRate(), kept, "NAV unchanged");

        // the next valid post is relayed as usual
        vm.recordLogs();
        _react(_log(ORIGIN, address(beacon), rc.NAV_POSTED_TOPIC(), 0, abi.encode(rate + 1, ts + 3), 6));
        (, n) = _callbacks();
        assertEq(n, 1);
    }

    /// Code-review finding: the RVM must track the CAPPED rate the oracle stores, not the raw post.
    function test_ReactTracksCappedRate() public {
        uint256 r0 = rc.lastRate();
        uint64 ts = uint64(block.timestamp + 1 days);
        _react(_log(ORIGIN, address(beacon), rc.NAV_POSTED_TOPIC(), 0, abi.encode(r0 * 103 / 100, ts), 1)); // +3%
        assertEq(rc.lastRate(), r0 * (1e18 + 1e15) / 1e18, "capped at +0.1% for one day");
        // the receiver ends up with the same number
        vm.warp(ts);
        vm.prank(proxy);
        rOracle.receiveRate(address(rc), r0 * 103 / 100, ts);
        assertEq(rOracle.rate(), rc.lastRate(), "RVM and oracle agree");
        // an older post doesn't move it
        _react(_log(ORIGIN, address(beacon), rc.NAV_POSTED_TOPIC(), 0, abi.encode(r0 / 2, ts - 1), 2));
        assertEq(rc.lastRate(), r0 * (1e18 + 1e15) / 1e18);
    }

    function test_ReactTriggersOnlyNearNavAndDebounces() public {
        (int24 nav,) = MandateLib.navTicks(rc.lastRate(), true);
        vm.recordLogs();
        _react(_swapLog(nav + 20, 100)); // far: nothing
        (, uint256 far) = _callbacks();
        assertEq(far, 0, "a swap 20 bps from NAV triggers nothing");
        vm.recordLogs();
        _react(_swapLog(nav + 3, 101)); // near: trigger
        _react(_swapLog(nav, 105)); // within debounce: nothing
        _react(_swapLog(nav, 111)); // after debounce: trigger
        (Vm.Log[] memory cbs, uint256 n) = _callbacks();
        assertEq(n, 2);
        bytes memory payload = abi.decode(cbs[0].data, (bytes));
        assertEq(payload, abi.encodeWithSignature("trigger(address,address)", address(0), address(eVault)));

        // another pool's swap is ignored
        vm.recordLogs();
        IReactive.LogRecord memory other = _swapLog(nav, 500);
        other.topic1 = uint256(PoolId.unwrap(sId));
        _react(other);
        (, n) = _callbacks();
        assertEq(n, 0);

        // a real BaseRebased resets the window
        vm.recordLogs();
        _react(_log(DEST, address(eVault), rc.BASE_REBASED_TOPIC(), 0, "", 600));
        _react(_swapLog(nav, 605));
        (, n) = _callbacks();
        assertEq(n, 0, "debounced after a rebase");
    }

    function test_ReactOnlyFromSystem() public {
        // react() runs only when the system contract delivers a log: nobody else can feed it fake events
        IReactive.LogRecord memory l = _swapLog(0, 1);
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, address(this), SYSTEM));
        rc.react(l);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, stranger, SYSTEM));
        rc.react(l);
    }

    // ------------------------------------------------------------ end to end (fork stand-in)

    /// NAV grows -> beacon posts -> react relays -> receiver updates; price returns to NAV -> swap -> react
    /// triggers -> RebaseTrigger re-bases the vault through the public path.
    function test_ReactiveFlowsEndToEnd() public {
        // the vault's pool uses the regular oracle here; the reactive oracle is checked for the relay itself
        _accrue(15);
        vm.warp(block.timestamp + 1 days);
        oracle.update();
        vm.warp(block.timestamp + 1 days);
        vm.roll(block.number + 100);
        oracle.update();
        assertTrue(eVault.needsRebase());

        // flow 1: NAV relay
        uint256 posted = beacon.poke();
        vm.recordLogs();
        _react(_log(ORIGIN, address(beacon), rc.NAV_POSTED_TOPIC(), 0, abi.encode(posted, uint64(block.timestamp)), 1));
        (Vm.Log[] memory cbs,) = _callbacks();
        _deliver(cbs[0]);
        assertGt(rOracle.rate(), 0);
        assertEq(rOracle.lastUpdate(), block.timestamp);

        // flow 2: price back near NAV, a swap is observed, trigger re-bases
        (,, int24 nav,) = enforceHook.bandOf(eId);
        _pushTo(eKey, nav);
        vm.warp(block.timestamp + 1 hours);
        vm.roll(block.number + 300);
        oracle.update();
        vm.recordLogs();
        _react(_swapLog(nav, block.number));
        (cbs,) = _callbacks();
        vm.expectEmit(false, false, false, false, address(eVault));
        emit IMandateVault.BaseRebased(0, 0, 0, address(0));
        uint256 g = _deliver(cbs[0]);
        assertFalse(eVault.needsRebase(), "base re-centred on the new band");
        // the callback gas limit must cover a full rebase through the trigger, with headroom
        emit log_named_uint("trigger -> rebaseBase gas", g);
        assertLt(g, uint256(rc.CALLBACK_GAS()) * 80 / 100, "fits in CALLBACK_GAS with 20% headroom");
    }

    /// @dev What the Reactive callback proxy does: replace the first address argument with the address of the
    ///      reactive contract that requested the callback, then call.
    function _deliver(Vm.Log memory cb) internal returns (uint256 gasUsed) {
        address target = address(uint160(uint256(cb.topics[2])));
        bytes memory payload = abi.decode(cb.data, (bytes));
        address sender = address(rc);
        assembly {
            mstore(add(payload, 36), sender) // first arg slot after the 4-byte selector
        }
        uint256 limit = rc.CALLBACK_GAS();
        vm.prank(proxy);
        uint256 g0 = gasleft();
        (bool ok, bytes memory r) = target.call{gas: limit}(payload);
        gasUsed = g0 - gasleft();
        assertTrue(ok, string(r));
    }
}
