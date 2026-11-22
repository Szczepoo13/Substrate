// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Vm} from "forge-std/Test.sol";
import {LocalInfra} from "../utils/MandateFixture.sol";
import {MandateVault} from "../../src/MandateVault.sol";
import {IMandateVault} from "../../src/interfaces/IMandateVault.sol";
import {Plan, Snapshot} from "../../src/libraries/MandateTypes.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";

/// @notice Study C: 200 random scenes on the real bytecode, so the "$ blocked" figure isn't one hand-picked story.
///         Each seed draws a scene; both pools get the same trades and the allocator sends the same plan to the
///         protected vault and its unprotected twin. Measured: the protected vault's value minus the twin's, at NAV,
///         after the price is back on NAV (positive = the hook saved money, negative = the rule cost money).
///           seeds   0- 99  attack: a push of 5-60 bps, the allocator re-centres in the same or the next block (a range
///                          of random width and size, on the price or covering tick, memory and NAV), the attacker
///                          swaps back through it the block after
///           seeds 100-179  honest: no push, 1-5 blocks of ordinary trades, the allocator re-centres with a mandate-
///                          sized range, 2-10 more blocks of trades (fees), then the price settles on NAV
///           seeds 180-199  held push: a 5-25 bps push that holds for 30 minutes (traded every minute) before the
///                          allocator moves: outside what the hook refuses, shown so the limit is visible
///         `SEEDS=1 forge test --mt test_SeedsWrite` writes deployments/seeds.json for the README and the dashboard.
contract SeedsTest is LocalInfra {
    uint256 internal constant N = 200;

    struct Scene {
        uint256 seed;
        uint8 kind; // 0 attack, 1 honest, 2 held push
        int24 push;
        uint8 timing; // 0 same block, 1 next block, 2 after 30 min
        int24 width;
        bool approved;
        uint8 reason;
        int256 savedUsd; // protected vault value change minus the twin's, USD at NAV (1e18)
        int256 attackerProtectedUsd;
        int256 attackerTwinUsd;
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

    // ------------------------------------------------------------ randomness and money

    function _rand(uint256 seed, uint256 k, uint256 lo, uint256 hi) internal pure returns (uint256) {
        return lo + uint256(keccak256(abi.encode(seed, k))) % (hi - lo + 1);
    }

    function _traderUsd() internal view returns (int256) {
        return int256(usde.balanceOf(trader) + susde.balanceOf(trader) * oracle.rate() / 1e18);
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

    /// the same ordinary trade on both pools (direction and size from the seed)
    function _noise(uint256 seed, uint256 k) internal {
        bool zeroForOne = _rand(seed, k, 0, 1) == 1;
        uint256 amt = _rand(seed, k + 1, 1_000, 40_000) * 1e18;
        _swapExactIn(eKey, zeroForOne, amt);
        _swapExactIn(sKey, zeroForOne, amt);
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

    /// a range on the current price (`careful` = also covering memory and NAV with the mandate's margin)
    function _plan(uint256 seed, bool careful, int24 width) internal view returns (Plan memory p) {
        Snapshot memory s = enforceHook.snapshot(eId);
        if (careful) {
            int24 lo = _min3(s.tick, s.ema, s.navTick) - 5;
            int24 hi = _max3(s.tick, s.ema + 1, s.navTick) + 5;
            int24 need = hi - lo + 1;
            if (width < need) width = need;
            p.tickLower = lo - (width - need) / 2;
        } else {
            p.tickLower = s.tick - width / 2;
        }
        p.tickUpper = p.tickLower + width;
        p.expectedTick = s.tick;
        p.maxTickSlippage = 100;
        p.deadline = uint64(block.timestamp + 1 hours);
        uint256 share = _rand(seed, 50, 30, 100); // % of the mandate's size cap
        p.liquidity = uint128(uint256(_maxActiveLiq(eVault, p.tickLower, p.tickUpper)) * share / 100);
    }

    function _min3(int24 a, int24 b, int24 c) internal pure returns (int24 m) {
        m = a < b ? a : b;
        m = m < c ? m : c;
    }

    function _max3(int24 a, int24 b, int24 c) internal pure returns (int24 m) {
        m = a > b ? a : b;
        m = m > c ? m : c;
    }

    // ------------------------------------------------------------ one scene

    function _scene(uint256 seed) internal returns (Scene memory sc) {
        sc.seed = seed;
        sc.kind = seed < 100 ? 0 : seed < 180 ? 1 : 2;
        uint256 id = vm.snapshotState();
        int24 nav = enforceHook.snapshot(eId).navTick;
        int256 e0 = _vaultUsd(eVault);
        int256 t0 = _vaultUsd(sVault);
        bool careful = _rand(seed, 1, 0, 1) == 1;
        sc.width = int24(int256(_rand(seed, 2, careful ? 30 : 12, 60)));

        if (sc.kind == 1) {
            // honest: ordinary trades, a mandate-sized re-centre, more trades, then the price settles on NAV
            uint256 before = _rand(seed, 3, 1, 5);
            for (uint256 b; b < before; ++b) {
                _nextBlock();
                _noise(seed, 10 + 2 * b);
            }
            _nextBlock();
            sc.timing = 1;
            Plan memory p = _plan(seed, true, int24(int256(_rand(seed, 4, 30, 60))));
            sc.width = p.tickUpper - p.tickLower;
            (sc.approved, sc.reason) = _propose(eVault, p);
            _propose(sVault, p);
            uint256 after_ = _rand(seed, 5, 2, 10);
            for (uint256 b; b < after_; ++b) {
                _nextBlock();
                _noise(seed, 30 + 2 * b);
            }
            _nextBlock();
            _pushTo(eKey, nav);
            _pushTo(sKey, nav);
        } else {
            // a push of both pools; fast: the allocator moves in the same or the next block; held: 30 minutes later
            sc.push = int24(int256(_rand(seed, 6, 5, sc.kind == 0 ? 60 : 25)));
            _nextBlock();
            sc.attackerProtectedUsd += _swapTo(eKey, nav + sc.push);
            sc.attackerTwinUsd += _swapTo(sKey, nav + sc.push);
            if (sc.kind == 0) {
                sc.timing = uint8(_rand(seed, 7, 0, 1));
                if (sc.timing == 1) _nextBlock();
            } else {
                sc.timing = 2;
                for (uint256 m; m < 30; ++m) {
                    vm.roll(block.number + 5);
                    vm.warp(block.timestamp + 60);
                    _swapExactIn(eKey, false, 1e9);
                    _swapExactIn(sKey, false, 1e9);
                }
            }
            Plan memory p = _plan(seed, careful, sc.width);
            sc.width = p.tickUpper - p.tickLower;
            (sc.approved, sc.reason) = _propose(eVault, p);
            _propose(sVault, p);
            _nextBlock(); // the attacker swaps back to NAV through whatever liquidity is there
            sc.attackerProtectedUsd += _swapTo(eKey, nav);
            sc.attackerTwinUsd += _swapTo(sKey, nav);
        }
        sc.savedUsd = (_vaultUsd(eVault) - e0) - (_vaultUsd(sVault) - t0);
        vm.revertToState(id);
    }

    // ------------------------------------------------------------ what the study backs

    /// Over every fast attack (allocator moves within a block of the push): the attacker never profits on the
    /// protected pool, and a move gets through only when the push is within the mandate's tolerance (10 bps inside
    /// the block, 5 bps from the price memory the block after), where it costs the attacker more than it moves.
    function test_SeedsFastAttacksNeverPay() public {
        for (uint256 seed; seed < 100; ++seed) {
            Scene memory sc = _scene(seed);
            assertLe(sc.attackerProtectedUsd, 0, "attacker never profits on the protected pool");
            // each vault is its pool's only LP: what the protected vault kept over its twin is exactly what the
            // attacker made less on the protected pool (the measurement checks itself, to a cent)
            assertApproxEqAbs(sc.savedUsd, sc.attackerTwinUsd - sc.attackerProtectedUsd, 1e16, "zero-sum at NAV");
            if (sc.approved) {
                assertLe(sc.push, sc.timing == 0 ? int24(10) : int24(5), "only a push within tolerance passes");
            }
        }
    }

    function test_SeedsWrite() public {
        if (!vm.envOr("SEEDS", false)) return;
        string memory rows = "[";
        for (uint256 seed; seed < N; ++seed) {
            Scene memory sc = _scene(seed);
            string memory r = string.concat(
                '{"seed":',
                vm.toString(sc.seed),
                ',"kind":',
                vm.toString(sc.kind),
                ',"push":',
                vm.toString(sc.push),
                ',"timing":',
                vm.toString(sc.timing),
                ',"width":',
                vm.toString(sc.width),
                ',"approved":',
                sc.approved ? "true" : "false",
                ',"reason":',
                vm.toString(sc.reason),
                ',"savedUsd":"',
                vm.toString(sc.savedUsd)
            );
            r = string.concat(
                r,
                '","attackerProtectedUsd":"',
                vm.toString(sc.attackerProtectedUsd),
                '","attackerTwinUsd":"',
                vm.toString(sc.attackerTwinUsd),
                '"}'
            );
            rows = string.concat(rows, seed == 0 ? "" : ",", r);
        }
        rows = string.concat(rows, "]");
        vm.writeFile(
            "./deployments/seeds.json",
            string.concat('{"vaultUsd":"', vm.toString(_vaultUsd(eVault)), '","scenes":', rows, "}")
        );
    }
}
