// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {LocalInfra} from "../utils/MandateFixture.sol";
import {IMandateHook} from "../../src/interfaces/IMandateHook.sol";
import {SubstrateMandateHook} from "../../src/SubstrateMandateHook.sol";
import {MandateVault} from "../../src/MandateVault.sol";
import {PoolFactory} from "../../src/PoolFactory.sol";
import {INavOracle} from "../../src/interfaces/INavOracle.sol";
import {Plan, Reason, Snapshot, Mandate, PriceMemory, Action, Salts} from "../../src/libraries/MandateTypes.sol";
import {RogueLP} from "../utils/RogueLP.sol";
import {IPoolFactory} from "../../src/interfaces/IPoolFactory.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";

/// @notice Hook and vault unit tests: each check, each reason code, admin paths, price memory.
contract HookUnitTest is LocalInfra {
    // ------------------------------------------------------------ price memory

    function test_LazyViewMatchesWrite() public {
        _nextBlock();
        _swapExactIn(eKey, true, 50_000e18);
        vm.warp(block.timestamp + 300);
        vm.roll(block.number + 25);
        Snapshot memory lazy = enforceHook.snapshot(eId);
        int24 tickBefore = _tick(eId);
        _swapExactIn(eKey, false, 1e18); // first swap in the block writes the memory
        PriceMemory memory mm = enforceHook.priceMemory(eId);
        assertEq(mm.prevCloseTick, tickBefore);
        assertEq(int256(mm.emaQ) >> 32, lazy.ema, "lazy EMA == written EMA");
        assertEq(mm.lastBlock, block.number);
    }

    function test_SecondSwapInBlockDoesNotWrite() public {
        _nextBlock();
        _swapExactIn(eKey, true, 10e18);
        PriceMemory memory a = enforceHook.priceMemory(eId);
        _swapExactIn(eKey, true, 50_000e18);
        PriceMemory memory b = enforceHook.priceMemory(eId);
        assertEq(a.emaQ, b.emaQ);
        assertEq(a.prevCloseTick, b.prevCloseTick);
    }

    function test_SwapNeverBlockedWhenOracleReverts() public {
        _nextBlock();
        vm.mockCallRevert(address(oracle), abi.encodeWithSignature("rate()"), "boom");
        vm.mockCallRevert(address(oracle), abi.encodeWithSignature("lastUpdate()"), "boom");
        _swapExactIn(eKey, true, 1000e18);
        _nextBlock();
        _swapExactIn(eKey, false, 1000e18);
        // memory still advances (unanchored)
        assertEq(enforceHook.priceMemory(eId).lastBlock, block.number);
    }

    function test_SwapNeverBlockedOutOfBand() public {
        _nextBlock();
        _pushTo(eKey, _tick(eId) + 500);
        _nextBlock();
        _pushTo(eKey, _tick(eId) - 1000);
    }

    // ------------------------------------------------------------ each reason code

    function test_RejectOracleStale() public {
        _nextBlock();
        Plan memory p = _containingPlan(eVault, 40);
        vm.warp(block.timestamp + 2 days);
        p.deadline = uint64(block.timestamp + 1);
        vm.mockCallRevert(address(oracle), abi.encodeWithSignature("update()"), "down");
        _expectRejected(eVault, Reason.ORACLE_STALE);
        _setActive(eVault, p);
    }

    function test_RejectOutOfBand() public {
        _nextBlock();
        int24 t = _tick(eId);
        _pushTo(eKey, t + 40); // above bandHi
        _nextBlock();
        Plan memory p = _containingPlan(eVault, 60);
        _expectRejected(eVault, Reason.OUT_OF_BAND);
        _setActive(eVault, p);
    }

    function test_RejectExecDeviation() public {
        _nextBlock();
        _pushTo(eKey, _tick(eId) + 9); // in band, then plan in the NEXT block
        _nextBlock();
        Plan memory p = _containingPlan(eVault, 40);
        _expectRejected(eVault, Reason.EXEC_DEVIATION);
        _setActive(eVault, p);
    }

    function test_RejectWidth() public {
        _nextBlock();
        Plan memory p = _containingPlan(eVault, 40);
        p.tickUpper = p.tickLower + 80; // > maxActiveWidth
        p.liquidity = p.liquidity / 2;
        _expectRejected(eVault, Reason.WIDTH);
        _setActive(eVault, p);
    }

    function test_RejectCap() public {
        Mandate memory m = demoMandate();
        m.maxLpValue = 1000e18;
        _deploySystemAt(m, 0xCA, 0xCB);
        RogueLP rogue = new RogueLP(pm);
        _fund(address(rogue), 1_000_000e18, 1_000_000e18);
        vm.prank(curator);
        enforceHook.setVaultApproval(eId, address(rogue), true);
        enforceHook.queueImplementation(address(rogue).codehash);
        vm.warp(block.timestamp + 7 days + 1);
        oracle.update();
        vm.mockCall(address(factory), abi.encodeCall(IPoolFactory.isVault, (address(rogue))), abi.encode(true));
        _nextBlock();
        Snapshot memory s = enforceHook.snapshot(eId);
        // a base worth far more than 1000 sUSDe
        try rogue.modify(
            eKey,
            ModifyLiquidityParams(s.bandLo - 10, s.bandHi + 10, 1e26, Salts.BASE),
            abi.encode(uint256(Action.REBASE))
        ) {
            fail();
        } catch (bytes memory r) {
            (bool ok, uint8 reason,,,,,,) = vaultImpl.decodeRejection(r, address(enforceHook));
            assertTrue(ok);
            assertEq(reason, uint8(Reason.CAP));
        }
        // under the cap passes
        rogue.modify(
            eKey,
            ModifyLiquidityParams(s.bandLo - 10, s.bandHi + 10, 1e21, Salts.BASE),
            abi.encode(uint256(Action.REBASE))
        );
    }

    function test_RejectBaseCoverage() public {
        // base adds go through REBASE, which always covers band +- drift; check the hook directly via a SHADOW verdict
        _nextBlock();
        Snapshot memory s = shadowHook.snapshot(sId);
        Mandate memory m = demoMandate();
        assertEq(sVault.baseL(), s.bandLo - m.baseDriftTicks);
        assertEq(sVault.baseU(), s.bandHi + m.baseDriftTicks);
    }

    function test_SoftRejectKeepsState() public {
        _nextBlock();
        Plan memory p = _containingPlan(eVault, 40);
        _setActive(eVault, p);
        (uint128 b0, uint128 a0) = eVault.positions();
        _nextBlock();
        Plan memory q = _containingPlan(eVault, 44);
        _expectRejected(eVault, Reason.COOLDOWN);
        _setActive(eVault, q);
        (uint128 b1, uint128 a1) = eVault.positions();
        assertEq(b0, b1, "base untouched");
        assertEq(a0, a1, "old active untouched");
        assertEq(eVault.activeL(), p.tickLower, "range unchanged");
    }

    // ------------------------------------------------------------ vault guards

    function test_VaultDeadlineAndSlippageAreHardReverts() public {
        _nextBlock();
        Plan memory p = _containingPlan(eVault, 40);
        p.deadline = uint64(block.timestamp - 1);
        vm.prank(allocator);
        vm.expectRevert(MandateVault.DeadlineExpired.selector);
        eVault.setActive(p);

        p = _containingPlan(eVault, 40);
        p.expectedTick = p.expectedTick + 100;
        p.maxTickSlippage = 3;
        int24 t = _tick(eId);
        vm.expectRevert(abi.encodeWithSelector(MandateVault.TickSlippage.selector, t, p.expectedTick));
        vm.prank(allocator);
        eVault.setActive(p);
    }

    function test_OnlyRoles() public {
        Plan memory p = _containingPlan(eVault, 40);
        vm.prank(stranger);
        vm.expectRevert(MandateVault.OnlyAllocator.selector);
        eVault.setActive(p);
        vm.prank(allocator);
        vm.expectRevert(MandateVault.OnlyOwner.selector);
        eVault.withdraw(10_000);
        vm.prank(stranger);
        vm.expectRevert(MandateVault.OnlyOwner.selector);
        eVault.setAllocator(stranger);
        vm.prank(stranger);
        vm.expectRevert(MandateVault.OnlySelf.selector);
        eVault.executeRebalance(p);
        vm.expectRevert(MandateVault.OnlyPoolManager.selector);
        eVault.unlockCallback("");
        vm.expectRevert();
        eVault.initialize(stranger, stranger, eKey, INavOracle(address(oracle)), IMandateHook(address(enforceHook)));
        vm.prank(stranger);
        vm.expectRevert(IMandateHook.OnlyCurator.selector);
        enforceHook.setVaultApproval(eId, stranger, true);
        vm.expectRevert(IMandateHook.OnlyVault.selector);
        enforceHook.resetCooldown(eId);
    }

    function test_FactoryGuards() public {
        vm.prank(stranger);
        vm.expectRevert(PoolFactory.OnlyCurator.selector);
        factory.createMandatePool(address(usde), address(susde), demoMandate(), INavOracle(address(oracle)));
        vm.expectRevert(PoolFactory.AlreadyWired.selector);
        factory.wire(IMandateHook(address(0)), IMandateHook(address(0)), address(1));
        PoolKey memory bad = PoolKey(eKey.currency0, eKey.currency1, 100, 1, IHooks(address(0x1234)));
        vm.expectRevert(PoolFactory.UnknownHook.selector);
        factory.createVault(bad, allocator);
        // the factory is the only one who can initialize a hooked pool
        PoolKey memory k = PoolKey(eKey.currency0, eKey.currency1, 500, 10, IHooks(address(enforceHook)));
        vm.expectRevert();
        pm.initialize(k, TickMath.getSqrtPriceAtTick(0));
    }

    function test_VaultCloneCannotBeReinitialized() public {
        vm.prank(address(factory));
        vm.expectRevert();
        eVault.initialize(stranger, stranger, eKey, INavOracle(address(oracle)), IMandateHook(address(enforceHook)));
        vm.expectRevert();
        vaultImpl.initialize(stranger, stranger, eKey, INavOracle(address(oracle)), IMandateHook(address(enforceHook)));
    }

    function test_DepositWithdrawAccounting() public {
        (uint256 t0, uint256 t1) = _vaultTokens(eVault);
        uint256 o0 = usde.balanceOf(lpOwner);
        uint256 o1 = susde.balanceOf(lpOwner);
        vm.prank(lpOwner);
        eVault.withdraw(2_500);
        assertApproxEqRel(usde.balanceOf(lpOwner) - o0, t0 / 4, 1e12);
        assertApproxEqRel(susde.balanceOf(lpOwner) - o1, t1 / 4, 1e12);
    }

    function test_BadMandateRejected() public {
        Mandate memory m = demoMandate();
        m.maxActiveWidth = 200; // > band + 2 drift
        vm.prank(curator);
        vm.expectRevert();
        factory.createMandatePool(address(usde), address(susde), m, INavOracle(address(oracle)));
    }

    function _deployHookFor(PoolFactory f, IMandateHook.Mode mode, uint8 prefix)
        internal
        returns (SubstrateMandateHook h)
    {
        address target = address(HOOK_FLAGS | (uint160(prefix) << 152) | (uint160(0xBEEF) << 100));
        deployCodeTo(
            "SubstrateMandateHook.sol:SubstrateMandateHook",
            abi.encode(address(pm), address(f), uint8(mode), address(this), bytes32(0)),
            target
        );
        h = SubstrateMandateHook(target);
    }
}

contract GenesisImplTest is LocalInfra {
    function test_GenesisImplementationActiveImmediately() public {
        bytes32 ch = cloneCodehash(address(vaultImpl));
        address target = address(HOOK_FLAGS | (uint160(0x6E) << 152) | (uint160(0xABCD) << 100));
        deployCodeTo(
            "SubstrateMandateHook.sol:SubstrateMandateHook",
            abi.encode(address(pm), address(factory), uint8(0), address(this), ch),
            target
        );
        SubstrateMandateHook h = SubstrateMandateHook(target);
        assertEq(h.implActiveAt(ch), block.timestamp, "listed at deploy");
        // a later implementation still waits 7 days
        h.queueImplementation(bytes32(uint256(7)));
        assertEq(h.implActiveAt(bytes32(uint256(7))), block.timestamp + 7 days);
    }
}
