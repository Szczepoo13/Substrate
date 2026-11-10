// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC4626} from "@openzeppelin/contracts/interfaces/IERC4626.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";

import {DeployLib} from "./DeployLib.sol";
import {PoolFactory} from "../src/PoolFactory.sol";
import {MandateVault} from "../src/MandateVault.sol";
import {NavOracle} from "../src/NavOracle.sol";
import {SubstrateMandateHook} from "../src/SubstrateMandateHook.sol";
import {IMandateHook} from "../src/interfaces/IMandateHook.sol";
import {SwapHelper} from "../src/test-only/SwapHelper.sol";

/// @notice Phase 1 on the mainnet fork (chain id 1): hooks (mined salts), factory, vault impl, oracle, SwapHelper,
///         implementation queued. Then `make deploy` warps 7 days and runs Setup.s.sol.
contract Deploy is DeployLib {
    address constant USDE = 0x4c9EDD5852cd905f086C759E8383e09bff1E68B3;
    address constant SUSDE = 0x9D39A5DE30e57443BfF2A8307A4256c8797A3497;

    function run() external {
        require(block.chainid == 1, "fork must keep chain id 1");
        IPoolManager pm = poolManagerFor(block.chainid);
        require(address(pm).code.length > 0, "canonical PoolManager missing");
        address deployer = msg.sender;

        vm.startBroadcast();
        PoolFactory factory = new PoolFactory(pm, deployer);
        // fork: no genesis implementation; queue + warp 7 days like a real upgrade (SPEC §8)
        SubstrateMandateHook enforce = deployHook(pm, address(factory), IMandateHook.Mode.ENFORCE, deployer, 0, 0);
        SubstrateMandateHook shadow = deployHook(pm, address(factory), IMandateHook.Mode.SHADOW, deployer, 0, 0);
        MandateVault impl = new MandateVault(pm, address(factory));
        factory.wire(IMandateHook(address(enforce)), IMandateHook(address(shadow)), address(impl));
        NavOracle oracle = new NavOracle(IERC4626(SUSDE), 1e15);
        SwapHelper swapper = new SwapHelper(pm);
        factory.setCurator(deployer, true);
        factory.setToken(USDE, true);
        factory.setToken(SUSDE, true);
        bytes32 ch = cloneCodehash(address(impl));
        enforce.queueImplementation(ch);
        shadow.queueImplementation(ch);
        vm.stopBroadcast();

        require(address(enforce) != address(shadow), "two hook instances");

        string memory j = "deploy";
        vm.serializeUint(j, "chainId", block.chainid);
        vm.serializeAddress(j, "poolManager", address(pm));
        vm.serializeAddress(j, "factory", address(factory));
        vm.serializeAddress(j, "enforceHook", address(enforce));
        vm.serializeAddress(j, "shadowHook", address(shadow));
        vm.serializeAddress(j, "vaultImpl", address(impl));
        vm.serializeAddress(j, "oracle", address(oracle));
        vm.serializeAddress(j, "swapHelper", address(swapper));
        vm.serializeAddress(j, "usde", USDE);
        vm.serializeAddress(j, "susde", SUSDE);
        string memory out = vm.serializeAddress(j, "deployer", deployer);
        vm.writeJson(out, "./deployments/local.json");
    }
}
