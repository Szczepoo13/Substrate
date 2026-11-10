// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";

import {DeployLib} from "./DeployLib.sol";
import {PoolFactory} from "../src/PoolFactory.sol";
import {NavOracle} from "../src/NavOracle.sol";
import {SubstrateMandateHook} from "../src/SubstrateMandateHook.sol";
import {INavOracle} from "../src/interfaces/INavOracle.sol";

/// @notice Phase 2 (after the 7-day implementation timelock): ENFORCE pool + SHADOW twin, one vault per allocator
///         in each pool, curator approvals. Allocators default to anvil accounts #1..#3
///         (range bot, AI agent, greedy MM); override with ALLOCATOR_BOT / ALLOCATOR_AGENT / ALLOCATOR_GREEDY.
contract Setup is DeployLib {
    using PoolIdLibrary for PoolKey;

    function run() external {
        string memory path = vm.envOr("DEPLOYMENTS", string("./deployments/local.json"));
        string memory json = vm.readFile(path);
        PoolFactory factory = PoolFactory(vm.parseJsonAddress(json, ".factory"));
        NavOracle oracle = NavOracle(vm.parseJsonAddress(json, ".oracle"));
        address usde = vm.parseJsonAddress(json, ".usde");
        address susde = vm.parseJsonAddress(json, ".susde");
        address[3] memory allocs = [
            vm.envOr("ALLOCATOR_BOT", address(0x70997970C51812dc3A010C7d01b50e0d17dc79C8)),
            vm.envOr("ALLOCATOR_AGENT", address(0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC)),
            vm.envOr("ALLOCATOR_GREEDY", address(0x90F79bf6EB2c4f870365E785982E1f101E93b906))
        ];

        vm.startBroadcast();
        oracle.update();
        (PoolKey memory eKey, PoolKey memory sKey) =
            factory.createMandatePool(usde, susde, demoMandate(), INavOracle(address(oracle)));
        address[3] memory eVaults;
        address[3] memory sVaults;
        for (uint256 i; i < 3; ++i) {
            eVaults[i] = factory.createVault(eKey, allocs[i]);
            sVaults[i] = factory.createVault(sKey, allocs[i]);
            SubstrateMandateHook(address(eKey.hooks)).setVaultApproval(eKey.toId(), eVaults[i], true);
            SubstrateMandateHook(address(sKey.hooks)).setVaultApproval(sKey.toId(), sVaults[i], true);
        }
        vm.stopBroadcast();

        string memory j = "setup";
        vm.serializeBytes32(j, "enforcePoolId", PoolId.unwrap(eKey.toId()));
        vm.serializeBytes32(j, "shadowPoolId", PoolId.unwrap(sKey.toId()));
        vm.serializeAddress(j, "allocators", _arr(allocs));
        vm.serializeAddress(j, "enforceVaults", _arr(eVaults));
        string memory out = vm.serializeAddress(j, "shadowVaults", _arr(sVaults));
        vm.writeJson(out, path, ".setup");
    }

    function _arr(address[3] memory a) internal pure returns (address[] memory r) {
        r = new address[](3);
        for (uint256 i; i < 3; ++i) {
            r[i] = a[i];
        }
    }
}
