// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Vm} from "forge-std/Test.sol";
import {LocalInfra} from "../utils/MandateFixture.sol";
import {RogueLP} from "../utils/RogueLP.sol";
import {IMandateHook} from "../../src/interfaces/IMandateHook.sol";
import {IPoolFactory} from "../../src/interfaces/IPoolFactory.sol";
import {IMandateVault} from "../../src/interfaces/IMandateVault.sol";
import {MandateVault} from "../../src/MandateVault.sol";
import {SubstrateMandateHook} from "../../src/SubstrateMandateHook.sol";
import {Plan, Reason, Snapshot, Action, Salts, PriceMemory} from "../../src/libraries/MandateTypes.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {CustomRevert} from "@uniswap/v4-core/src/libraries/CustomRevert.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";

/// @dev Looks like a vault from the outside (same owner, same pair, expected allocator) but isn't factory-made.
contract FakeVault {
    address public owner;
    address public allocator;
    PoolKey internal k;

    constructor(address o, address a, PoolKey memory key) {
        owner = o;
        allocator = a;
        k = key;
    }

    function poolKey() external view returns (PoolKey memory) {
        return k;
    }

    function receiveMigration() external {}
}

/// @notice Tests written to kill surviving mutants: each pins one rule precisely (reason codes, both modes).
contract PolicyEdgesTest is LocalInfra {
    RogueLP rogue;

    function setUp() public override {
        super.setUp();
        rogue = new RogueLP(pm);
        _fund(address(rogue), 1_000_000e18, 1_000_000e18);
    }

    function _admitRogue() internal {
        vm.prank(curator);
        enforceHook.setVaultApproval(eId, address(rogue), true);
        enforceHook.queueImplementation(address(rogue).codehash);
        vm.warp(block.timestamp + 7 days + 1);
        vm.roll(block.number + 1);
        oracle.update();
        vm.mockCall(address(factory), abi.encodeCall(IPoolFactory.isVault, (address(rogue))), abi.encode(true));
    }

    function _hd(Action a) internal pure returns (bytes memory) {
        return abi.encode(uint256(a));
    }

    /// @dev Calls the rogue LP and returns the hook's rejection reason (or 255 when it didn't revert).
    function _reason(ModifyLiquidityParams memory p, Action a) internal returns (uint8) {
        try rogue.modify(eKey, p, _hd(a)) {
            return 255;
        } catch (bytes memory r) {
            (bool ok, uint8 reason,,,,,,) = vaultImpl.decodeRejection(r, address(enforceHook));
            assertTrue(ok, "expected a HookRejected");
            return reason;
        }
    }

    function _rogueBase() internal returns (int24 bl, int24 bu) {
        Snapshot memory s = enforceHook.snapshot(eId);
        (bl, bu) = (s.bandLo - 10, s.bandHi + 10);
        rogue.modify(eKey, ModifyLiquidityParams(bl, bu, 1e24, Salts.BASE), _hd(Action.REBASE));
    }

    function test_CooldownAppliesToRebaseWithNewRange() public {
        _admitRogue();
        _nextBlock();
        _rogueBase();
        Plan memory p = _containingPlan(eVault, 40);
        rogue.modify(eKey, ModifyLiquidityParams(p.tickLower, p.tickUpper, 1e20, Salts.ACTIVE), _hd(Action.REBALANCE));
        rogue.modify(eKey, ModifyLiquidityParams(p.tickLower, p.tickUpper, -1e20, Salts.ACTIVE), _hd(Action.REBALANCE));
        // REBASE is exempt only for the SAME range
        uint8 r = _reason(ModifyLiquidityParams(p.tickLower - 1, p.tickUpper - 1, 1e20, Salts.ACTIVE), Action.REBASE);
        assertEq(r, uint8(Reason.COOLDOWN));
        // same range under REBASE passes
        rogue.modify(eKey, ModifyLiquidityParams(p.tickLower, p.tickUpper, 1e20, Salts.ACTIVE), _hd(Action.REBASE));
    }

    function test_BaseCoverageRequired() public {
        _admitRogue();
        _nextBlock();
        Snapshot memory s = enforceHook.snapshot(eId);
        uint8 r = _reason(ModifyLiquidityParams(s.bandLo - 9, s.bandHi + 10, 1e22, Salts.BASE), Action.REBASE);
        assertEq(r, uint8(Reason.BASE_COVERAGE), "1 tick short on the low side");
        r = _reason(ModifyLiquidityParams(s.bandLo - 10, s.bandHi + 9, 1e22, Salts.BASE), Action.REBASE);
        assertEq(r, uint8(Reason.BASE_COVERAGE), "1 tick short on the high side");
    }

    function test_BaseAddNeedsRebaseAction() public {
        _admitRogue();
        _nextBlock();
        Snapshot memory s = enforceHook.snapshot(eId);
        uint8 r = _reason(ModifyLiquidityParams(s.bandLo - 10, s.bandHi + 10, 1e22, Salts.BASE), Action.REBALANCE);
        assertEq(r, uint8(Reason.BAD_ACTION));
    }

    function test_BaseRemoveNeedsRebaseAction() public {
        _admitRogue();
        _nextBlock();
        (int24 bl, int24 bu) = _rogueBase();
        uint8 r = _reason(ModifyLiquidityParams(bl, bu, -1e22, Salts.BASE), Action.REBALANCE);
        assertEq(r, uint8(Reason.BAD_ACTION));
    }

    function test_UnadmittedAddIsNotAdmitted() public {
        // approved by the curator, but code not listed and not factory-made
        vm.prank(curator);
        enforceHook.setVaultApproval(eId, address(rogue), true);
        _nextBlock();
        Plan memory p = _containingPlan(eVault, 40);
        vm.expectRevert(
            abi.encodeWithSelector(
                CustomRevert.WrappedError.selector,
                address(enforceHook),
                IHooks.beforeAddLiquidity.selector,
                abi.encodeWithSelector(IMandateHook.NotAdmitted.selector),
                abi.encodePacked(Hooks.HookCallFailed.selector)
            )
        );
        rogue.modify(eKey, ModifyLiquidityParams(p.tickLower, p.tickUpper, 1e18, Salts.ACTIVE), _hd(Action.REBALANCE));
    }

    function test_RevokedVaultCannotMove() public {
        _nextBlock();
        vm.prank(curator);
        enforceHook.setVaultApproval(eId, address(eVault), false);
        assertFalse(enforceHook.admitted(eId, address(eVault)));
        Plan memory p = _containingPlan(eVault, 40);
        vm.prank(allocator);
        vm.expectRevert(); // NotAdmitted is not a policy rejection: rethrown
        eVault.setActive(p);
        // re-approval restores it
        vm.prank(curator);
        enforceHook.setVaultApproval(eId, address(eVault), true);
        _setActive(eVault, p);
        (, uint128 a) = eVault.positions();
        assertGt(a, 0);
    }

    function test_SecondSwapKeepsBlockOpen() public {
        _nextBlock();
        int24 t0 = _tick(eId);
        _pushTo(eKey, t0 + 6); // first swap of the block moves the tick
        _swapExactIn(eKey, false, 10_000e18); // second swap
        PriceMemory memory mm = enforceHook.priceMemory(eId);
        assertEq(mm.prevCloseTick, t0, "prevClose stays the tick before the FIRST swap of the block");
        Snapshot memory s = enforceHook.snapshot(eId);
        assertEq(s.prevClose, t0);
    }

    function test_ActiveRemoveNeedsPriceChecks() public {
        _nextBlock();
        _setActive(eVault, _containingPlan(eVault, 40));
        _nextBlock();
        _pushTo(eKey, _tick(eId) + 20); // same block as the removal
        Plan memory p = _containingPlan(eVault, 40);
        p.liquidity = 0; // just pull the active range
        _expectRejected(eVault, Reason.INTRA_BLOCK);
        _setActive(eVault, p);
    }

    function test_OutOfBandBeatsOtherReasons() public {
        _nextBlock();
        _pushTo(eKey, _tick(eId) + 45);
        _passTime(2 hours); // memory catches up as far as the band anchor allows
        oracle.update();
        _expectRejected(eVault, Reason.OUT_OF_BAND);
        _setActive(eVault, _containingPlan(eVault, 60));
    }

    function test_MigrateToNonVaultRejected() public {
        FakeVault fake = new FakeVault(lpOwner, allocator, eKey);
        vm.prank(lpOwner);
        vm.expectRevert(MandateVault.BadMigrationTarget.selector);
        eVault.migrateTo(address(fake), allocator);
        // a real vault of ANOTHER owner is refused too
        MandateVault other = _newVault(eKey, stranger, allocator);
        vm.prank(lpOwner);
        vm.expectRevert(MandateVault.BadMigrationTarget.selector);
        eVault.migrateTo(address(other), allocator);
    }

    function test_ShadowStillEnforcesAdmission() public {
        vm.prank(curator);
        shadowHook.setVaultApproval(sId, address(sVault), false);
        _nextBlock();
        Plan memory p = _containingPlan(sVault, 40);
        vm.prank(allocator);
        vm.expectRevert();
        sVault.setActive(p);
    }
}

/// @notice Code-review finding: allocator rotation must not be a way around the curator's cooldown.
contract CooldownBypassTest is LocalInfra {
    function test_SameAllocatorDoesNotResetCooldown() public {
        _nextBlock();
        _setActive(eVault, _containingPlan(eVault, 40));
        _nextBlock();
        vm.recordLogs();
        vm.prank(lpOwner);
        eVault.setAllocator(allocator); // same address: no reset, no rotation event
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            assertTrue(
                logs[i].topics[0] != IMandateVault.AllocatorRotated.selector, "no-op rotation must not be logged"
            );
        }
        _expectRejected(eVault, Reason.COOLDOWN);
        _setActive(eVault, _containingPlan(eVault, 44));
    }

    function test_RotationResetIsRateLimited() public {
        address b = makeAddr("allocB");
        _nextBlock();
        _setActive(eVault, _containingPlan(eVault, 40));
        vm.prank(lpOwner);
        eVault.setAllocator(b); // first rotation: reset allowed
        _nextBlock();
        _setActive(eVault, _containingPlan(eVault, 44)); // b acts at once
        (, uint128 a1) = eVault.positions();
        assertGt(a1, 0);
        // rotate back inside the cooldown: the hook refuses the reset, the vault records it
        vm.expectEmit(false, false, false, false, address(eVault));
        emit IMandateVault.CooldownResetFailed("");
        vm.prank(lpOwner);
        eVault.setAllocator(allocator);
        assertEq(eVault.allocator(), allocator, "rotation itself still happens");
        _nextBlock();
        _expectRejected(eVault, Reason.COOLDOWN);
        _setActive(eVault, _containingPlan(eVault, 40));
    }
}

contract RejectionTagTest is LocalInfra {
    function test_RebaseRejectionTaggedRebase() public {
        _nextBlock();
        _pushTo(eKey, _tick(eId) + 45); // out of band
        _nextBlock();
        vm.recordLogs();
        vm.prank(lpOwner);
        eVault.rebaseBase();
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool found;
        for (uint256 i; i < logs.length; ++i) {
            if (
                logs[i].emitter == address(eVault)
                    && logs[i].topics[0] == IMandateVault.PolicyViolationRejected.selector
            ) {
                (uint8 reason,,,,,,, uint8 action) =
                    abi.decode(logs[i].data, (uint8, int24, int24, int24, int24, int24, int24, uint8));
                assertEq(reason, uint8(Reason.OUT_OF_BAND));
                assertEq(action, uint8(Action.REBASE), "rebase rejections are tagged REBASE");
                found = true;
            }
        }
        assertTrue(found);
    }
}
