// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";

/// @notice Mainnet fork settings. Fork tests must run on chain id 1 against the canonical PoolManager.
abstract contract ForkConfig is Test {
    address internal constant POOL_MANAGER = 0x000000000004444c5dc75cB358380D2e3dE08A90;
    address internal constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    address internal constant USDE = 0x4c9EDD5852cd905f086C759E8383e09bff1E68B3;
    address internal constant SUSDE = 0x9D39A5DE30e57443BfF2A8307A4256c8797A3497;
    uint256 internal constant DEFAULT_FORK_BLOCK = 26_385_000;

    function _fork() internal {
        string memory rpc = vm.envOr("MAINNET_RPC_URL", string("https://eth.drpc.org"));
        uint256 blockNo = vm.envOr("FORK_BLOCK", DEFAULT_FORK_BLOCK);
        vm.createSelectFork(rpc, blockNo);
        require(block.chainid == 1, "fork must keep chain id 1");
        require(POOL_MANAGER.code.length > 0, "canonical PoolManager missing: not a mainnet fork");
    }
}
