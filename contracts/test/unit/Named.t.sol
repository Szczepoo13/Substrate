// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {LocalInfra} from "../utils/MandateFixture.sol";
import {RogueLP} from "../utils/RogueLP.sol";
import {IMandateHook} from "../../src/interfaces/IMandateHook.sol";
import {IMandateVault} from "../../src/interfaces/IMandateVault.sol";
import {INavOracle} from "../../src/interfaces/INavOracle.sol";
import {IPoolFactory} from "../../src/interfaces/IPoolFactory.sol";
import {MandateVault} from "../../src/MandateVault.sol";
import {SubstrateMandateHook} from "../../src/SubstrateMandateHook.sol";
import {NavOracle} from "../../src/NavOracle.sol";
import {Plan, Reason, Snapshot, Mandate, Action, Salts} from "../../src/libraries/MandateTypes.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {CustomRevert} from "@uniswap/v4-core/src/libraries/CustomRevert.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";

/// @notice Named tests from SPEC §10 (mock infra, chain 31337).
contract NamedTest is LocalInfra {
    using PoolIdLibrary for PoolKey;

    RogueLP rogue;

    function setUp() public override {
        super.setUp();
        rogue = new RogueLP(pm);
        _fund(address(rogue), 100_000e18, 100_000e18);
    }

    // ------------------------------------------------------------ helpers

    /// @dev Make `rogue` admitted on `h`: curator approval, codehash queued + timelock passed, factory says vault.
    function _admitRogue(SubstrateMandateHook h, PoolKey memory key) internal {
        vm.prank(curator);
        h.setVaultApproval(_id(key), address(rogue), true);
        h.queueImplementation(address(rogue).codehash);
        vm.warp(block.timestamp + 7 days + 1);
        oracle.update();
        vm.mockCall(address(factory), abi.encodeCall(IPoolFactory.isVault, (address(rogue))), abi.encode(true));
    }

    function _id(PoolKey memory k) internal pure returns (PoolId) {
        return k.toId();
    }

    function _hd(Action a) internal pure returns (bytes memory) {
        return abi.encode(uint256(a));
    }

    function _wrapped(address hook_, bytes4 sel, bytes memory inner) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(
            CustomRevert.WrappedError.selector, hook_, sel, inner, abi.encodePacked(Hooks.HookCallFailed.selector)
        );
    }

    // ------------------------------------------------------------ tests

    function test_CloneOfOtherImplRejected() public {
        // a clone of a DIFFERENT implementation, approved by the curator, still isn't admitted
        MandateVault otherImpl = new MandateVault(pm, address(factory));
        address fake = Clones.clone(address(otherImpl));
        vm.prank(curator);
        enforceHook.setVaultApproval(eId, fake, true);
        assertFalse(enforceHook.admitted(eId, fake), "other impl clone not admitted");
        assertFalse(factory.isVault(fake));

        // arbitrary code, even if the factory were fooled, needs its codehash listed
        vm.prank(curator);
        enforceHook.setVaultApproval(eId, address(rogue), true);
        vm.mockCall(address(factory), abi.encodeCall(IPoolFactory.isVault, (address(rogue))), abi.encode(true));
        int24 t = _tick(eId);
        vm.expectRevert();
        rogue.modify(eKey, ModifyLiquidityParams(t - 100, t + 100, 1e18, Salts.ACTIVE), _hd(Action.REBALANCE));
        assertFalse(enforceHook.admitted(eId, address(rogue)));
    }

    function test_RatioUsesPostDelta() public {
        _nextBlock();
        Plan memory p = _containingPlan(eVault, 40);
        // pre-op active = 0 would pass; post-op (r * active' > base) must fail
        p.liquidity = p.liquidity * 100 / 95 * 105 / 100; // ~105% of the ratio limit
        _expectRejected(eVault, Reason.RATIO);
        _setActive(eVault, p);
        (, uint128 a) = eVault.positions();
        assertEq(a, 0);

        // removal side: removing base below r * active (post-op) is rejected for admitted code
        _admitRogue(enforceHook, eKey);
        _nextBlock();
        Snapshot memory s = enforceHook.snapshot(eId);
        (int24 bl, int24 bu) = (s.bandLo - 10, s.bandHi + 10);
        rogue.modify(eKey, ModifyLiquidityParams(bl, bu, 1e24, Salts.BASE), _hd(Action.REBASE));
        Plan memory rp = _containingPlan(eVault, 40);
        uint256 unit = enforceHook.positionValue(eId, 1e18, rp.tickLower, rp.tickUpper);
        uint256 baseVal = enforceHook.positionValue(eId, 1e24, bl, bu);
        uint128 aLiq = uint128(baseVal * 1e18 / unit / 12 * 90 / 100);
        rogue.modify(
            eKey,
            ModifyLiquidityParams(rp.tickLower, rp.tickUpper, int256(uint256(aLiq)), Salts.ACTIVE),
            _hd(Action.REBALANCE)
        );
        // pre-op base (1e24) would pass the ratio; post-op (half) must not
        vm.expectRevert();
        rogue.modify(eKey, ModifyLiquidityParams(bl, bu, -5e23, Salts.BASE), _hd(Action.REBASE));
    }

    function test_RebaseWithExistingActive() public {
        _nextBlock();
        Plan memory p = _containingPlan(eVault, 40);
        _setActive(eVault, p);
        (uint128 b0, uint128 a0) = eVault.positions();
        assertGt(a0, 0);

        // inside the active cooldown: REBASE re-adds the SAME active range (exempt from cooldown)
        vm.warp(block.timestamp + 10 minutes);
        vm.roll(block.number + 50);
        vm.expectEmit(false, false, false, false, address(eVault));
        emit IMandateVault.BaseRebased(0, 0, 0, address(0));
        vm.prank(lpOwner);
        eVault.rebaseBase();
        (uint128 b1, uint128 a1) = eVault.positions();
        assertGt(b1, 0);
        assertGt(a1, 0, "active re-added");
        assertEq(eVault.activeL(), p.tickLower);
        assertEq(eVault.activeU(), p.tickUpper);
        // ratio holds after the rebase
        uint256 bv = enforceHook.positionValue(eId, b1, eVault.baseL(), eVault.baseU());
        uint256 av = enforceHook.positionValue(eId, a1, eVault.activeL(), eVault.activeU());
        assertLe(av * 12, bv);
        b0;
    }

    function test_OwnerExitWithStaleOracle() public {
        _nextBlock();
        _setActive(eVault, _containingPlan(eVault, 40));
        vm.warp(block.timestamp + 5 days);
        vm.mockCallRevert(address(oracle), abi.encodeWithSignature("update()"), "down");
        vm.mockCallRevert(address(oracle), abi.encodeWithSignature("rate()"), "down");
        vm.mockCallRevert(address(oracle), abi.encodeWithSignature("lastUpdate()"), "down");

        vm.expectEmit(false, false, false, false, address(eVault));
        emit IMandateVault.OracleUpdateFailed("");
        vm.prank(lpOwner);
        eVault.withdraw(5_000);
        (uint128 b, uint128 a) = eVault.positions();
        assertGt(b, 0, "half left");
        vm.prank(lpOwner);
        eVault.withdraw(10_000);
        (b, a) = eVault.positions();
        assertEq(b + a, 0);
    }

    function test_WrappedErrorDecoded() public view {
        bytes memory inner = abi.encodeWithSelector(
            IMandateHook.HookRejected.selector,
            uint8(Reason.EXEC_DEVIATION),
            int24(-2283),
            int24(-2283),
            int24(-2292),
            int24(-2292),
            int24(-2302),
            int24(-2261)
        );
        bytes memory w = _wrapped(address(enforceHook), IHooks.beforeAddLiquidity.selector, inner);
        (bool ok, uint8 r, int24 tick, int24 pc, int24 ema, int24 nav, int24 lo, int24 hi) =
            eVault.decodeRejection(w, address(enforceHook));
        assertTrue(ok);
        assertEq(r, uint8(Reason.EXEC_DEVIATION));
        assertEq(tick, -2283);
        assertEq(pc, -2283);
        assertEq(ema, -2292);
        assertEq(nav, -2292);
        assertEq(lo, -2302);
        assertEq(hi, -2261);
    }

    function test_UnknownErrorRethrown() public {
        // decoder: other target, other inner error, empty data, plain error => not a hook rejection
        bytes memory inner = abi.encodeWithSelector(IMandateHook.HookRejected.selector, 1, 0, 0, 0, 0, 0, 0);
        (bool ok,,,,,,,) = eVault.decodeRejection(_wrapped(address(0xbad), bytes4(0), inner), address(enforceHook));
        assertFalse(ok, "other target");
        (ok,,,,,,,) = eVault.decodeRejection(
            _wrapped(address(enforceHook), bytes4(0), abi.encodeWithSelector(IMandateHook.NotAdmitted.selector)),
            address(enforceHook)
        );
        assertFalse(ok, "NotAdmitted is not a policy rejection");
        (ok,,,,,,,) = eVault.decodeRejection("", address(enforceHook));
        assertFalse(ok, "empty");
        (ok,,,,,,,) = eVault.decodeRejection(abi.encodeWithSignature("Error(string)", "x"), address(enforceHook));
        assertFalse(ok, "string error");

        // end to end: not enough idle tokens => ERC20 error is rethrown (tx reverts, no soft reject)
        _nextBlock();
        Plan memory p = _containingPlan(eVault, 40);
        p.liquidity = p.liquidity * 50;
        Mandate memory m = demoMandate();
        m; // ratio would also fail, so isolate: SHADOW vault only checks ratio as a verdict and continues
        vm.prank(allocator);
        vm.expectRevert();
        sVault.setActive(p);
    }

    function test_NoStackedRanges() public {
        _admitRogue(enforceHook, eKey);
        _nextBlock();
        Snapshot memory s = enforceHook.snapshot(eId);
        rogue.modify(eKey, ModifyLiquidityParams(s.bandLo - 10, s.bandHi + 10, 1e24, Salts.BASE), _hd(Action.REBASE));
        Plan memory p = _containingPlan(eVault, 40);
        uint128 small = 1e20;
        rogue.modify(
            eKey,
            ModifyLiquidityParams(p.tickLower, p.tickUpper, int256(uint256(small)), Salts.ACTIVE),
            _hd(Action.REBALANCE)
        );
        vm.warp(block.timestamp + 5 hours);
        oracle.update();
        _nextBlock();
        // a second active range while the first still has liquidity
        vm.expectRevert(
            _wrapped(
                address(enforceHook),
                IHooks.beforeAddLiquidity.selector,
                abi.encodeWithSelector(
                    IMandateHook.HookRejected.selector,
                    uint8(Reason.RANGE_STACKED),
                    s.tick,
                    s.tick,
                    enforceHook.snapshot(eId).ema,
                    s.navTick,
                    s.bandLo,
                    s.bandHi
                )
            )
        );
        rogue.modify(
            eKey,
            ModifyLiquidityParams(p.tickLower - 1, p.tickUpper - 1, int256(uint256(small)), Salts.ACTIVE),
            _hd(Action.REBALANCE)
        );
    }

    function test_BadSaltRejected() public {
        _admitRogue(enforceHook, eKey);
        _admitRogue(shadowHook, sKey);
        _nextBlock();
        int24 t = _tick(eId);
        bytes memory e = _wrapped(
            address(enforceHook),
            IHooks.beforeAddLiquidity.selector,
            abi.encodeWithSelector(IMandateHook.BadSalt.selector)
        );
        vm.expectRevert(e);
        rogue.modify(eKey, ModifyLiquidityParams(t - 30, t + 30, 1e18, bytes32(uint256(2))), _hd(Action.REBALANCE));
        // SHADOW enforces salt too
        vm.expectRevert(
            _wrapped(
                address(shadowHook),
                IHooks.beforeAddLiquidity.selector,
                abi.encodeWithSelector(IMandateHook.BadSalt.selector)
            )
        );
        rogue.modify(sKey, ModifyLiquidityParams(t - 30, t + 30, 1e18, bytes32(uint256(2))), _hd(Action.REBALANCE));
    }

    function test_OwnerExitOnAddRejected() public {
        _admitRogue(enforceHook, eKey);
        _admitRogue(shadowHook, sKey);
        _nextBlock();
        int24 t = _tick(eId);
        bytes memory inner =
            abi.encodeWithSelector(IMandateHook.HookRejected.selector, uint8(Reason.BAD_ACTION), 0, 0, 0, 0, 0, 0);
        vm.expectRevert(_wrapped(address(enforceHook), IHooks.beforeAddLiquidity.selector, inner));
        rogue.modify(eKey, ModifyLiquidityParams(t - 30, t + 30, 1e18, Salts.ACTIVE), _hd(Action.OWNER_EXIT));
        vm.expectRevert(_wrapped(address(shadowHook), IHooks.beforeAddLiquidity.selector, inner));
        rogue.modify(sKey, ModifyLiquidityParams(t - 30, t + 30, 1e18, Salts.ACTIVE), _hd(Action.OWNER_EXIT));
    }

    function test_CooldownResetOnRotation() public {
        _nextBlock();
        Plan memory p = _containingPlan(eVault, 40);
        _setActive(eVault, p);

        _nextBlock();
        Plan memory q = _containingPlan(eVault, 42); // different range within the cooldown
        _expectRejected(eVault, Reason.COOLDOWN);
        _setActive(eVault, q);

        address newAlloc = makeAddr("newAllocator");
        vm.expectEmit(true, true, false, false, address(enforceHook));
        emit IMandateHook.CooldownReset(eId, address(eVault));
        vm.prank(lpOwner);
        eVault.setAllocator(newAlloc);

        vm.prank(newAlloc);
        eVault.setActive(q);
        assertEq(eVault.activeL(), q.tickLower);
        assertEq(eVault.activeU(), q.tickUpper);
    }

    function test_PublicRebaseOnlyNearNav() public {
        _nextBlock();
        // base is fresh: nobody else may rebase
        assertFalse(eVault.needsRebase());
        vm.prank(stranger);
        vm.expectRevert(MandateVault.NotAuthorized.selector);
        eVault.rebaseBase();

        // NAV grows ~15 bps: the band drifts beyond base coverage (needsRebase), but price is now far from NAV
        _accrue(15);
        vm.warp(block.timestamp + 1 days);
        oracle.update(); // capped at +10 bps for one day
        vm.warp(block.timestamp + 1 days);
        vm.roll(block.number + 100);
        oracle.update(); // the remaining ~5 bps
        assertTrue(eVault.needsRebase(), "band moved");
        (,, int24 nav,) = enforceHook.bandOf(eId);
        assertGt(_abs(_tick(eId) - nav), 5);
        vm.prank(stranger);
        vm.expectRevert(MandateVault.NotAuthorized.selector);
        eVault.rebaseBase();

        // price returns to NAV and the memory settles => anyone (e.g. Reactive's RebaseTrigger) can rebase
        _pushTo(eKey, nav);
        vm.warp(block.timestamp + 1 hours);
        vm.roll(block.number + 300);
        oracle.update();
        vm.expectEmit(false, false, false, false, address(eVault));
        emit IMandateVault.BaseRebased(0, 0, 0, address(0));
        vm.prank(stranger);
        eVault.rebaseBase();
        assertFalse(eVault.needsRebase());
    }

    function test_MigrationNotBlockable() public {
        _nextBlock();
        _setActive(eVault, _containingPlan(eVault, 40));
        address alloc2 = makeAddr("alloc2");
        MandateVault target = _newVault(eKey, lpOwner, alloc2);
        (uint256 t0, uint256 t1) = _vaultTokens(eVault);

        // hostile conditions: price out of band, oracle stale and reverting, source approval revoked
        _pushTo(eKey, _tick(eId) - 300);
        vm.prank(curator);
        enforceHook.setVaultApproval(eId, address(eVault), false);
        vm.warp(block.timestamp + 3 days);
        vm.mockCallRevert(address(oracle), abi.encodeWithSignature("update()"), "down");

        // wrong expected allocator is refused
        vm.prank(lpOwner);
        vm.expectRevert(MandateVault.BadMigrationTarget.selector);
        eVault.migrateTo(address(target), allocator);

        vm.prank(lpOwner);
        eVault.migrateTo(address(target), alloc2);
        (uint128 b, uint128 a) = eVault.positions();
        assertEq(b + a, 0);
        assertEq(usde.balanceOf(address(eVault)) + susde.balanceOf(address(eVault)), 0);
        assertGt(usde.balanceOf(address(target)) + susde.balanceOf(address(target)), 0);
        t0;
        t1;
        // a stranger can't migrate
        vm.prank(stranger);
        vm.expectRevert(MandateVault.OnlyOwner.selector);
        target.migrateTo(address(eVault), allocator);
    }

    function test_DonationCapped() public {
        uint256 r0 = oracle.rate();
        _accrue(500); // 5% donation
        vm.warp(block.timestamp + 6 hours);
        vm.expectEmit(false, false, false, true, address(oracle));
        emit INavOracle.NavCheckpoint(r0 * (1e18 + 1e15 * 6 hours / 1 days) / 1e18, true);
        oracle.update();
        assertEq(oracle.rate(), r0 * (1e18 + 1e15 * 6 hours / 1 days) / 1e18, "capped by elapsed time");

        // the cap grows with elapsed time, not with the number of calls
        uint256 r1 = oracle.rate();
        oracle.update();
        oracle.update();
        assertEq(oracle.rate(), r1, "same block: no extra growth");
    }

    /// Code-review finding: a zero / out-of-range NAV read must never be stored (it could never grow back).
    function test_ZeroNavIgnored() public {
        uint256 r0 = oracle.rate();
        vm.mockCall(address(susde), abi.encodeWithSignature("convertToAssets(uint256)", 1e18), abi.encode(uint256(0)));
        vm.warp(block.timestamp + 1 hours);
        vm.expectEmit(false, false, false, true, address(oracle));
        emit NavOracle.NavIgnored(0);
        oracle.update();
        assertEq(oracle.rate(), r0, "rate kept");
        vm.clearMockedCalls();
        oracle.update();
        assertGt(oracle.rate(), 0);
    }

    function test_TimelockedImplementation() public {
        bytes32 ch = cloneCodehash(address(vaultImpl));
        assertEq(address(eVault).codehash, ch, "clone codehash formula");
        enforceHook.removeImplementation(ch);
        assertFalse(enforceHook.admitted(eId, address(eVault)), "removal is immediate");

        enforceHook.queueImplementation(ch);
        vm.warp(block.timestamp + 7 days - 10);
        assertFalse(enforceHook.admitted(eId, address(eVault)), "still timelocked");
        oracle.update();
        vm.prank(lpOwner);
        vm.expectRevert(); // NotAdmitted is not a policy rejection: rethrown
        eVault.rebaseBase();

        vm.warp(block.timestamp + 11);
        assertTrue(enforceHook.admitted(eId, address(eVault)));
        vm.prank(stranger);
        vm.expectRevert(IMandateHook.OnlyOwner.selector);
        enforceHook.queueImplementation(bytes32(uint256(1)));
    }

    function _abs(int24 x) internal pure returns (uint24) {
        return uint24(x < 0 ? -x : x);
    }
}
