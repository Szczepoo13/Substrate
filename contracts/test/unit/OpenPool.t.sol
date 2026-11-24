// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Vm} from "forge-std/Test.sol";
import {LocalInfra} from "../utils/MandateFixture.sol";
import {RogueLP} from "../utils/RogueLP.sol";
import {MandateVault} from "../../src/MandateVault.sol";
import {IMandateHook} from "../../src/interfaces/IMandateHook.sol";
import {INavOracle} from "../../src/interfaces/INavOracle.sol";
import {MandateLib} from "../../src/libraries/MandateLib.sol";
import {Plan, Reason, Action, Salts} from "../../src/libraries/MandateTypes.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {CustomRevert} from "@uniswap/v4-core/src/libraries/CustomRevert.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";

/// @notice An open mandate pool: anyone may provide liquidity, as on any v4 pool, and every vault the factory made is
///         still held to the mandate on every move. Outside LPs manage their own money, so the mandate doesn't apply
///         to them; the curator's mandate is for the capital handed to an operator.
contract OpenPoolTest is LocalInfra {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    RogueLP lp; // ordinary LP code: not made by the factory, never approved

    function _openPool() internal pure override returns (bool) {
        return true;
    }

    function setUp() public override {
        super.setUp();
        lp = new RogueLP(pm);
        _fund(address(lp), 3_000_000e18, 3_000_000e18);
    }

    function test_OpenPoolIsMarkedAndHashed() public view {
        assertTrue(enforceHook.isOpen(eId), "protected pool open");
        assertTrue(shadowHook.isOpen(sId), "twin open");
        // R4: the hash covers the mandate, the oracle, the orientation and whether the pool is open
        bytes32 want =
            MandateLib.hash(demoMandate(), INavOracle(address(oracle)), enforceHook.yieldIsCurrency1(eId), true);
        assertEq(enforceHook.mandateHash(eId), want, "hook");
        assertEq(shadowHook.mandateHash(sId), want, "twin");
        bytes32 closed =
            MandateLib.hash(demoMandate(), INavOracle(address(oracle)), enforceHook.yieldIsCurrency1(eId), false);
        assertTrue(closed != want, "open and closed pools have different hashes");
    }

    /// Any range, salt and hookData, in and out, with no verdict and nothing recorded in the hook.
    function test_OutsiderAddsAndRemovesFreely() public {
        _nextBlock();
        int24 t = _tick(eId);
        bytes32 salt = bytes32(uint256(7));
        vm.recordLogs();
        lp.modify(eKey, ModifyLiquidityParams(t - 1, t + 1, 1e21, salt), ""); // 2 ticks: WIDTH for a vault
        lp.modify(eKey, ModifyLiquidityParams(t - 500, t + 500, 1e21, Salts.ACTIVE), _hd(Action.OWNER_EXIT));
        (uint128 liq,,) = pm.getPositionInfo(eId, address(lp), t - 1, t + 1, salt);
        assertEq(liq, 1e21, "added");
        lp.modify(eKey, ModifyLiquidityParams(t - 1, t + 1, -1e21, salt), "");
        lp.modify(eKey, ModifyLiquidityParams(t - 500, t + 500, -1e21, Salts.ACTIVE), _hd(Action.REBALANCE));
        (liq,,) = pm.getPositionInfo(eId, address(lp), t - 1, t + 1, salt);
        assertEq(liq, 0, "removed");
        _assertNoVerdict(vm.getRecordedLogs());
        (int24 bL, int24 bU, int24 aL, int24 aU, uint64 last, uint64 reset) = enforceHook.vaultState(eId, address(lp));
        assertEq(bL | bU | aL | aU, 0, "no ranges recorded");
        assertEq(last | reset, 0, "no cooldown");
        assertFalse(enforceHook.admitted(eId, address(lp)), "not a vault");
    }

    /// The mandate is for capital handed to an operator: an outside LP may add on a pushed price, its own money.
    function test_OutsiderMayAddOnAPushedPrice() public {
        _nextBlock();
        _pushTo(eKey, _tick(eId) + 28);
        int24 t = _tick(eId);
        lp.modify(eKey, ModifyLiquidityParams(t - 2, t + 2, 1e21, Salts.BASE), "");
        (uint128 liq,,) = pm.getPositionInfo(eId, address(lp), t - 2, t + 2, Salts.BASE);
        assertEq(liq, 1e21);
    }

    /// The managed vault is held to the mandate as in a closed pool, with outside liquidity around it.
    function test_VaultStillUnderTheMandate() public {
        _nextBlock();
        int24 t0 = _tick(eId);
        lp.modify(eKey, ModifyLiquidityParams(t0 - 200, t0 + 200, 1e22, Salts.BASE), "");
        lp.modify(sKey, ModifyLiquidityParams(t0 - 200, t0 + 200, 1e22, Salts.BASE), "");
        _pushTo(eKey, t0 + 28);
        _pushTo(sKey, t0 + 28);
        _nextBlock();
        _expectRejected(eVault, Reason.EXEC_DEVIATION);
        _setActive(eVault, _containingPlan(eVault, 40));
        _setActive(sVault, _containingPlan(sVault, 40));
        (, uint128 sActive) = sVault.positions();
        assertGt(sActive, 0, "the twin executes it");
    }

    /// The curator's kill switch holds: a revoked factory vault is refused, not waved through as an outsider.
    function test_RevokedVaultIsNotAnOutsider() public {
        _nextBlock();
        Plan memory p = _containingPlan(eVault, 40);
        vm.prank(curator);
        enforceHook.setVaultApproval(eId, address(eVault), false);
        vm.prank(allocator);
        vm.expectRevert(); // NotAdmitted is not a policy rejection: the vault rethrows it
        eVault.setActive(p);
    }

    /// A factory vault the curator never approved is refused too.
    function test_UnapprovedFactoryVaultIsNotAnOutsider() public {
        vm.prank(lpOwner);
        MandateVault v = MandateVault(factory.createVault(eKey, allocator));
        _fund(lpOwner, DEPOSIT0, DEPOSIT1);
        _deposit(v, lpOwner, DEPOSIT0, DEPOSIT1);
        _nextBlock();
        vm.prank(lpOwner);
        vm.expectRevert();
        v.rebaseBase();
        (uint128 b,) = v.positions();
        assertEq(b, 0, "no liquidity added");
    }

    /// Outside liquidity in the vault's own range and salt is not the vault's: ratio and cap read the vault's positions.
    function test_OutsiderCannotInflateTheVaultsBase() public {
        _nextBlock();
        (uint128 bLiq,) = eVault.positions();
        lp.modify(eKey, ModifyLiquidityParams(eVault.baseL(), eVault.baseU(), int256(uint256(bLiq)), Salts.BASE), "");
        Plan memory p = _containingPlan(eVault, 40);
        p.liquidity = p.liquidity * 2; // 95% of the allowed size, doubled
        _expectRejected(eVault, Reason.RATIO);
        _setActive(eVault, p);
    }

    /// The owner's exit and the allocator's ordinary moves are unchanged by an open pool.
    function test_VaultWorksAsUsual() public {
        _nextBlock();
        _setActive(eVault, _containingPlan(eVault, 40));
        (, uint128 a) = eVault.positions();
        assertGt(a, 0, "an in-mandate move is approved");
        vm.prank(lpOwner);
        eVault.withdraw(10_000);
        (uint128 b, uint128 a2) = eVault.positions();
        assertEq(b + a2, 0, "the owner exits fully");
    }

    function _assertNoVerdict(Vm.Log[] memory logs) internal view {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(enforceHook)) {
                assertTrue(logs[i].topics[0] != IMandateHook.HookVerdict.selector, "no verdict for an outsider");
            }
        }
    }

    function _hd(Action a) internal pure returns (bytes memory) {
        return abi.encode(uint256(a));
    }
}

/// @notice The default, a closed pool: only admitted vaults provide liquidity, so every LP in it is under the mandate.
contract ClosedPoolTest is LocalInfra {
    using PoolIdLibrary for PoolKey;

    function test_ClosedPoolRefusesOutsideLps() public {
        assertFalse(enforceHook.isOpen(eId), "closed by default");
        RogueLP lp = new RogueLP(pm);
        _fund(address(lp), 100_000e18, 100_000e18);
        _nextBlock();
        int24 t = _tick(eId);
        vm.expectRevert(
            abi.encodeWithSelector(
                CustomRevert.WrappedError.selector,
                address(enforceHook),
                IHooks.beforeAddLiquidity.selector,
                abi.encodeWithSelector(IMandateHook.NotAdmitted.selector),
                abi.encodePacked(Hooks.HookCallFailed.selector)
            )
        );
        lp.modify(eKey, ModifyLiquidityParams(t - 100, t + 100, 1e21, Salts.BASE), "");
    }

    /// R4: the hash says everything that decides a verdict: the mandate, the oracle, which side is the yield token and
    /// whether the pool is open. Change any one of them and the hash changes.
    function test_HashCoversOracleOrientationAndOpenness() public view {
        bool c1 = enforceHook.yieldIsCurrency1(eId);
        INavOracle o = INavOracle(address(oracle));
        bytes32 h = enforceHook.mandateHash(eId);
        assertEq(h, MandateLib.hash(demoMandate(), o, c1, false), "closed pool");
        assertTrue(h != MandateLib.hash(demoMandate(), INavOracle(address(0xBEEF)), c1, false), "another oracle");
        assertTrue(h != MandateLib.hash(demoMandate(), o, !c1, false), "the other orientation");
        assertTrue(h != MandateLib.hash(demoMandate(), o, c1, true), "open");
        assertTrue(h != keccak256(abi.encode(demoMandate())), "not just the mandate");
    }
}
