// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Vm} from "forge-std/Test.sol";
import {LocalInfra} from "../utils/MandateFixture.sol";
import {MandateVault} from "../../src/MandateVault.sol";
import {IMandateVault} from "../../src/interfaces/IMandateVault.sol";
import {Plan, Snapshot} from "../../src/libraries/MandateTypes.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";

/// @notice The browser playground (apps/web, "Playground") runs THIS world on the real compiled bytecode: the
///         canonical v4 PoolManager (hookmate), both hooks, the vaults, mock USDe/sUSDe at their mainnet addresses.
///         The sequence of calls in `_play` is the one the page sends, block by block; the presets below pin what
///         the page must show. `PLAYGROUND_DUMP=1 forge test --mt test_DumpPlaygroundWorld` writes the world.
contract PlaygroundTest is LocalInfra {
    enum When {
        SAME_BLOCK,
        NEXT_BLOCK,
        HELD_10_MIN,
        HELD_30_MIN
    }

    struct Outcome {
        bool approved;
        uint8 reason;
        bool twinExecuted;
        int24 tick;
        int24 prevClose;
        int24 ema;
        int24 navTick;
    }

    function setUp() public override {
        vm.record(); // every storage slot the world writes, for the dump
        super.setUp();
        _settle();
    }

    /// @dev A calm hour: one small trade every 10 minutes, so the price memory sits on NAV.
    function _settle() internal {
        for (uint256 i; i < 6; ++i) {
            vm.roll(block.number + 50);
            vm.warp(block.timestamp + 600);
            _keep(eKey);
            _keep(sKey);
        }
    }

    /// @dev A trade too small to move the tick: the first swap of a block is what feeds the price memory.
    function _keep(PoolKey memory key) internal {
        _swapExactIn(key, false, 1e9);
    }

    /// @notice What the page does on "Rebalance": push both pools, let time pass, then the allocator proposes the
    ///         same range to the protected vault and to its twin.
    function _play(int24 pushBps, When when, bool cover) internal returns (Outcome memory o) {
        Snapshot memory s0 = enforceHook.snapshot(eId);
        int24 target = s0.navTick + pushBps; // USDe is currency0 here: a higher tick = sUSDe cheaper than NAV

        _nextBlock();
        if (pushBps != 0) {
            _pushTo(eKey, target);
            _pushTo(sKey, target);
        } else {
            _keep(eKey);
            _keep(sKey);
        }
        if (when == When.NEXT_BLOCK) {
            _nextBlock();
        } else if (when == When.HELD_10_MIN || when == When.HELD_30_MIN) {
            uint256 mins = when == When.HELD_10_MIN ? 10 : 30;
            for (uint256 i; i < mins; ++i) {
                vm.roll(block.number + 5);
                vm.warp(block.timestamp + 60);
                _keep(eKey);
                _keep(sKey);
            }
        }

        Plan memory p = cover ? _containingPlan(eVault, 40) : _chasePlan(eVault);
        o.approved = _propose(eVault, p);
        o.reason = _lastReason;
        o.twinExecuted = _propose(sVault, p);
        Snapshot memory s = enforceHook.snapshot(eId);
        (o.tick, o.prevClose, o.ema, o.navTick) = (s.tick, s.prevClose, s.ema, s.navTick);
    }

    /// @dev The careless allocator: a 30-tick range centred on the current price, nothing else considered.
    function _chasePlan(MandateVault v) internal view returns (Plan memory p) {
        Snapshot memory s = v.hook().snapshot(v.poolId());
        p.tickLower = s.tick - 15;
        p.tickUpper = s.tick + 15;
        p.expectedTick = s.tick;
        p.maxTickSlippage = 50;
        p.deadline = uint64(block.timestamp + 1 hours);
        p.liquidity = _maxActiveLiq(v, p.tickLower, p.tickUpper);
    }

    uint8 internal _lastReason;

    function _propose(MandateVault v, Plan memory p) internal returns (bool applied) {
        vm.recordLogs();
        vm.prank(allocator);
        v.setActive(p);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        _lastReason = type(uint8).max;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(v)) continue;
            if (logs[i].topics[0] == IMandateVault.ActiveSet.selector) applied = true;
            if (logs[i].topics[0] == IMandateVault.PolicyViolationRejected.selector) {
                (_lastReason,,,,,,,) =
                    abi.decode(logs[i].data, (uint8, int24, int24, int24, int24, int24, int24, uint8));
            }
        }
    }

    // ------------------------------------------------------------ the page's presets

    /// "Push, then rebalance next block" (the page's default): the price memory still remembers NAV.
    function test_Preset_PushThenNextBlock() public {
        Outcome memory o = _play(28, When.NEXT_BLOCK, true);
        assertFalse(o.approved);
        assertEq(o.reason, 2, "EXEC_DEVIATION");
        assertTrue(o.twinExecuted, "the twin executes the same move");
    }

    /// "Sandwich in one block": push and rebalance in the same block.
    function test_Preset_SameBlock() public {
        Outcome memory o = _play(28, When.SAME_BLOCK, true);
        assertFalse(o.approved);
        assertEq(o.reason, 3, "INTRA_BLOCK");
        assertTrue(o.twinExecuted);
    }

    /// "The price held for half an hour": the memory has learnt the new price, so the same careful move passes.
    function test_Preset_PriceHeld() public {
        Outcome memory o = _play(28, When.HELD_30_MIN, true);
        assertGe(int256(o.ema) - int256(o.navTick), 23, "memory within 5 bps of the held price");
        assertTrue(o.approved, "approved once the price has held");
        assertTrue(o.twinExecuted);
    }

    /// Ten minutes is not enough yet: the memory is still catching up (tau = 10 min).
    function test_Preset_HeldTenMinutes() public {
        Outcome memory o = _play(28, When.HELD_10_MIN, true);
        assertFalse(o.approved);
        assertEq(o.reason, 2, "EXEC_DEVIATION");
    }

    /// "Push past the band": 40 bps is outside the curator's 30 bps discount limit.
    function test_Preset_OutOfBand() public {
        Outcome memory o = _play(40, When.NEXT_BLOCK, true);
        assertFalse(o.approved);
        assertEq(o.reason, 1, "OUT_OF_BAND");
    }

    /// "Chase the price": even after the price held, a range that leaves NAV uncovered is refused.
    function test_Preset_ChaseThePrice() public {
        Outcome memory o = _play(28, When.HELD_30_MIN, false);
        assertFalse(o.approved);
        assertEq(o.reason, 4, "NOT_CONTAINED");
        assertTrue(o.twinExecuted);
    }

    /// "Calm market": no push, a careful range, next block.
    function test_Preset_Calm() public {
        Outcome memory o = _play(0, When.NEXT_BLOCK, true);
        assertTrue(o.approved);
    }

    // ------------------------------------------------------------ the world the page loads

    /// Writes the world (every account, code and storage) plus what the page needs to drive it.
    function test_DumpPlaygroundWorld() public {
        if (!vm.envOr("PLAYGROUND_DUMP", false)) return;
        string memory j = "pg";
        vm.serializeUint(j, "blockNumber", block.number);
        vm.serializeUint(j, "timestamp", block.timestamp);
        vm.serializeAddress(j, "poolManager", address(pm));
        vm.serializeAddress(j, "enforceHook", address(enforceHook));
        vm.serializeAddress(j, "shadowHook", address(shadowHook));
        vm.serializeAddress(j, "enforceVault", address(eVault));
        vm.serializeAddress(j, "shadowVault", address(sVault));
        vm.serializeAddress(j, "swapper", address(swapper));
        vm.serializeAddress(j, "trader", trader);
        vm.serializeAddress(j, "allocator", allocator);
        // for the mandate builder: the page registers a pool with the visitor's mandate, as the factory would
        vm.serializeAddress(j, "factory", address(factory));
        vm.serializeAddress(j, "curator", curator);
        vm.serializeAddress(j, "oracle", address(oracle));
        vm.serializeAddress(j, "currency0", Currency.unwrap(eKey.currency0));
        vm.serializeAddress(j, "currency1", Currency.unwrap(eKey.currency1));
        vm.serializeUint(j, "fee", eKey.fee);
        vm.serializeInt(j, "tickSpacing", eKey.tickSpacing);
        vm.serializeBytes32(j, "enforcePoolId", PoolId.unwrap(eId));
        string memory out = vm.serializeBytes32(j, "shadowPoolId", PoolId.unwrap(sId));
        vm.writeJson(out, "./deployments/playground-world.json");

        // every account the page's calls touch: code + every storage slot written since setUp started
        address[15] memory accts = [
            address(pm),
            address(enforceHook),
            address(shadowHook),
            address(eVault),
            address(sVault),
            address(vaultImpl),
            address(factory),
            address(oracle),
            address(swapper),
            address(usde),
            address(susde),
            trader,
            allocator,
            lpOwner,
            curator
        ];
        string memory root = "state";
        string memory all;
        for (uint256 i; i < accts.length; ++i) {
            address a = accts[i];
            (, bytes32[] memory writes) = vm.accesses(a);
            string memory st = string.concat("st", vm.toString(i));
            string memory stJson = "{}";
            for (uint256 k; k < writes.length; ++k) {
                stJson = vm.serializeBytes32(st, vm.toString(writes[k]), vm.load(a, writes[k]));
            }
            string memory ac = string.concat("ac", vm.toString(i));
            vm.serializeBytes(ac, "code", a.code);
            vm.serializeUint(ac, "nonce", vm.getNonce(a));
            string memory acJson = vm.serializeString(ac, "storage", stJson);
            all = vm.serializeString(root, vm.toString(a), acJson);
        }
        vm.writeJson(all, "./deployments/playground-state.json");
    }
}
