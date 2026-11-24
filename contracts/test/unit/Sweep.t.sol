// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Vm} from "forge-std/Test.sol";
import {LocalInfra} from "../utils/MandateFixture.sol";
import {MandateVault} from "../../src/MandateVault.sol";
import {IMandateVault} from "../../src/interfaces/IMandateVault.sol";
import {Plan, Snapshot, Reason} from "../../src/libraries/MandateTypes.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";

/// @notice Study A: the push-then-rebalance attack swept over push size and range width, on the real bytecode.
///         Each scene: the attacker pushes both pools (block N); the allocator re-centres a range of width `w` on
///         the pushed price, sized at the mandate's own cap (block N+1); the attacker swaps back to NAV through it
///         (block N+2). Measured per pool: the vault's value change at NAV (fees included) and the attacker's PnL.
///         `SWEEP=1 forge test --mt test_SweepWrite` writes deployments/sweep.json (the ~$2M vault) and
///         sweep-x5/x25/x50.json (the same study with 5, 25 and 50 times the money, measured, not scaled).
contract SweepTest is LocalInfra {
    struct Scene {
        int24 push;
        int24 width;
        bool approved; // the protected pool's verdict on the allocator's move
        uint8 reason;
        int256 protectedUsd; // vault value change at NAV, USD (1e18)
        int256 twinUsd;
        int256 attackerProtectedUsd; // attacker PnL on each pool, USD (1e18)
        int256 attackerTwinUsd;
        uint256 activeUsd; // the allocator's position, USD at NAV (1e18)
    }

    function setUp() public override {
        super.setUp();
        for (uint256 i; i < 6; ++i) {
            vm.roll(block.number + 50);
            vm.warp(block.timestamp + 600);
            _swapExactIn(eKey, false, 1e9);
            _swapExactIn(sKey, false, 1e9);
        }
    }

    function _rate() internal view returns (uint256) {
        return oracle.rate();
    }

    /// trader's holdings in USD at NAV (USDe is currency0 here)
    function _traderUsd() internal view returns (int256) {
        return int256(usde.balanceOf(trader) + susde.balanceOf(trader) * _rate() / 1e18);
    }

    /// vault holdings incl. owed fees, in USD at the exact NAV, the same way the trader is valued (USDe is currency0)
    function _vaultUsd(MandateVault v) internal view returns (int256) {
        (uint256 t0, uint256 t1) = _vaultTokensWithFees(v);
        return int256(t0 + t1 * oracle.rate() / 1e18);
    }

    function _swapTo(PoolKey memory key, int24 tick) internal returns (int256 pnl) {
        int256 before = _traderUsd();
        _pushTo(key, tick);
        pnl = _traderUsd() - before;
    }

    function _scene(int24 push, int24 width) internal returns (Scene memory sc) {
        sc.push = push;
        sc.width = width;
        uint256 id = vm.snapshotState();
        Snapshot memory s0 = enforceHook.snapshot(eId);
        int24 nav = s0.navTick;
        int256 e0 = _vaultUsd(eVault);
        int256 t0 = _vaultUsd(sVault);

        _nextBlock(); // block N: the push
        sc.attackerProtectedUsd += _swapTo(eKey, nav + push);
        sc.attackerTwinUsd += _swapTo(sKey, nav + push);

        _nextBlock(); // block N+1: the allocator re-centres on the pushed price
        Snapshot memory s = enforceHook.snapshot(eId);
        Plan memory p;
        p.tickLower = s.tick - width / 2;
        p.tickUpper = p.tickLower + width;
        p.expectedTick = s.tick;
        p.maxTickSlippage = 50;
        p.deadline = uint64(block.timestamp + 1 hours);
        p.liquidity = _maxActiveLiq(eVault, p.tickLower, p.tickUpper);
        sc.activeUsd = uint256(int256(hookValueUsd(p)));
        (sc.approved, sc.reason) = _propose(eVault, p);
        _propose(sVault, p);

        _nextBlock(); // block N+2: the attacker swaps back to NAV through whatever liquidity is there
        sc.attackerProtectedUsd += _swapTo(eKey, nav);
        sc.attackerTwinUsd += _swapTo(sKey, nav);

        sc.protectedUsd = _vaultUsd(eVault) - e0;
        sc.twinUsd = _vaultUsd(sVault) - t0;
        vm.revertToState(id);
    }

    function hookValueUsd(Plan memory p) internal view returns (uint256) {
        return enforceHook.positionValue(eId, p.liquidity, p.tickLower, p.tickUpper) * _rate() / 1e18;
    }

    function _propose(MandateVault v, Plan memory p) internal returns (bool applied, uint8 reason) {
        reason = type(uint8).max;
        vm.recordLogs();
        vm.prank(allocator);
        v.setActive(p);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(v)) continue;
            if (logs[i].topics[0] == IMandateVault.ActiveSet.selector) applied = true;
            if (logs[i].topics[0] == IMandateVault.PolicyViolationRejected.selector) {
                (reason,,,,,,,) = abi.decode(logs[i].data, (uint8, int24, int24, int24, int24, int24, int24, uint8));
            }
        }
    }

    /// inside the band (up to 30 bps), just past it, and out to Gamma's size (its attacker pushed 11-12%)
    function _pushes() internal pure returns (int24[14] memory) {
        return [int24(5), 10, 15, 20, 28, 35, 45, 60, 100, 200, 400, 700, 1100, 1500];
    }

    function _widths() internal pure returns (int24[3] memory) {
        return [int24(12), 30, 60];
    }

    /// What the sweep backs: on the protected pool the attack never pays, whatever the push or the range; every
    /// attack that pays on the unprotected twin is refused on the protected pool, which comes out ahead of its twin;
    /// and the protected vault never ends behind its twin. A push of 1% or more is refused by the band itself and pays
    /// on the twin at every width: the loss the band exists for. Values at the exact NAV with every fee counted, owed or
    /// collected (`_vaultTokensWithFees`): each vault is its pool's only LP, so it loses exactly what the attacker
    /// makes. (Before 22.11 owed fees were left out, which made a twin that had poked its positions look a few
    /// dollars better; docs/KNOWN_LIMITATIONS.md M6.) The cost to honest allocators is measured in Seeds.t.sol.
    function test_SweepAttackNeverPaysOnTheProtectedPool() public {
        int24[14] memory pushes = _pushes();
        int24[3] memory widths = _widths();
        for (uint256 i; i < pushes.length; ++i) {
            for (uint256 j; j < widths.length; ++j) {
                Scene memory sc = _scene(pushes[i], widths[j]);
                if (pushes[i] >= 100) {
                    assertFalse(sc.approved, "a push of 1% or more is refused");
                    assertEq(sc.reason, uint8(Reason.OUT_OF_BAND), "by the band");
                    assertGt(sc.attackerTwinUsd, 0, "and it pays on the twin");
                }
                assertLe(sc.attackerProtectedUsd, 0, "attacker never profits on the protected pool");
                if (sc.attackerTwinUsd > 0) {
                    assertFalse(sc.approved, "a profitable attack is refused");
                    assertGt(sc.protectedUsd, sc.twinUsd, "and the protected vault comes out ahead");
                }
                assertGe(sc.protectedUsd, sc.twinUsd, "the protected vault never ends behind its twin");
            }
        }
    }

    function test_SweepWrite() public {
        if (!vm.envOr("SWEEP", false)) return;
        int24[14] memory pushes = _pushes();
        int24[3] memory widths = _widths();
        string memory rows = "[";
        for (uint256 i; i < pushes.length; ++i) {
            for (uint256 j; j < widths.length; ++j) {
                Scene memory sc = _scene(pushes[i], widths[j]);
                string memory r = string.concat(
                    '{"push":',
                    vm.toString(sc.push),
                    ',"width":',
                    vm.toString(sc.width),
                    ',"approved":',
                    sc.approved ? "true" : "false",
                    ',"reason":',
                    vm.toString(sc.reason),
                    ',"protectedUsd":"',
                    vm.toString(sc.protectedUsd),
                    '","twinUsd":"',
                    vm.toString(sc.twinUsd),
                    '","attackerProtectedUsd":"',
                    vm.toString(sc.attackerProtectedUsd),
                    '","attackerTwinUsd":"',
                    vm.toString(sc.attackerTwinUsd),
                    '","activeUsd":"',
                    vm.toString(sc.activeUsd),
                    '"}'
                );
                rows = string.concat(rows, i + j == 0 ? "" : ",", r);
            }
        }
        rows = string.concat(rows, "]");
        string memory out =
            string.concat('{"vaultUsd":"', vm.toString(_vaultUsd(eVault)), '","feePips":100,"scenes":', rows, "}");
        uint256 k = _scale();
        vm.writeFile(
            k == 1 ? "./deployments/sweep.json" : string.concat("./deployments/sweep-x", vm.toString(k), ".json"), out
        );
    }
}

/// @notice The same sweep on vaults 5, 25 and 50 times bigger (about $10M, $50M and $100M), measured directly.
contract SweepX5Test is SweepTest {
    function _scale() internal pure override returns (uint256) {
        return 5;
    }
}

contract SweepX25Test is SweepTest {
    function _scale() internal pure override returns (uint256) {
        return 25;
    }
}

contract SweepX50Test is SweepTest {
    function _scale() internal pure override returns (uint256) {
        return 50;
    }
}
