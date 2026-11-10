// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {MandateVault} from "../src/MandateVault.sol";
import {SwapHelper} from "../src/test-only/SwapHelper.sol";

interface IMintable {
    function mint(address to, uint256 amount) external;
}

/// @notice Testnet seeding: mint mock tokens, deposit into every vault from Setup, place the initial base,
///         approve the SwapHelper for smoke-test swaps. Mocks are mintable by anyone.
///   DEPLOYMENTS=./deployments/unichain-sepolia.json forge script script/Seed.s.sol --rpc-url ... --broadcast
contract Seed is Script {
    function run() external {
        string memory path = vm.envOr("DEPLOYMENTS", string("./deployments/unichain-sepolia.json"));
        string memory json = vm.readFile(path);
        address[] memory eV = vm.parseJsonAddressArray(json, ".setup.enforceVaults");
        address[] memory sV = vm.parseJsonAddressArray(json, ".setup.shadowVaults");
        address swapper = vm.parseJsonAddress(json, ".swapHelper");
        uint256 a0 = vm.envOr("SEED0", uint256(100_000e18));
        uint256 a1 = vm.envOr("SEED1", uint256(80_000e18));

        MandateVault first = MandateVault(eV[0]);
        IERC20 t0 = IERC20(Currency.unwrap(first.poolKey().currency0));
        IERC20 t1 = IERC20(Currency.unwrap(first.poolKey().currency1));

        vm.startBroadcast();
        IMintable(address(t0)).mint(msg.sender, a0 * 10);
        IMintable(address(t1)).mint(msg.sender, a1 * 10);
        t0.approve(swapper, type(uint256).max);
        t1.approve(swapper, type(uint256).max);
        for (uint256 i; i < eV.length; ++i) {
            _seed(MandateVault(eV[i]), t0, t1, a0, a1);
            _seed(MandateVault(sV[i]), t0, t1, a0, a1);
        }
        vm.stopBroadcast();
        SwapHelper(swapper); // silence unused import warnings in some solc versions
    }

    function _seed(MandateVault v, IERC20 t0, IERC20 t1, uint256 a0, uint256 a1) internal {
        t0.approve(address(v), a0);
        t1.approve(address(v), a1);
        v.deposit(a0, a1);
        v.rebaseBase();
    }
}
