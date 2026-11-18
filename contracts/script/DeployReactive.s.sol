// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {SubstrateReactive} from "../src/reactive/SubstrateReactive.sol";
import {DeployLib} from "./DeployLib.sol";

/// @notice REACTIVE (Lasna, chain 5318007), reactive-lib-omni. The receivers on Unichain Sepolia were bound to the
///         address this contract gets here (`reactiveSender`, predicted from the deployer's Lasna nonce): the
///         script checks the prediction still holds before broadcasting, and fails instead of deploying elsewhere.
///   forge script script/DeployReactive.s.sol --rpc-url $REACTIVE_RPC_URL --private-key $PRIVATE_KEY --broadcast
///   (REACTIVE_FUNDING_WEI, default 1 lREACT, pays for react() execution)
contract DeployReactive is DeployLib {
    function run() external {
        require(block.chainid == 5318007, "run on Reactive Lasna");
        string memory dst = vm.readFile("./deployments/unichain-sepolia.json");
        string memory org = vm.readFile("./deployments/sepolia.json");
        address[] memory eV = vm.parseJsonAddressArray(dst, ".setup.enforceVaults");
        uint256 funding = vm.envOr("REACTIVE_FUNDING_WEI", uint256(1 ether));
        address usde = vm.parseJsonAddress(dst, ".usde");
        address susde = vm.parseJsonAddress(dst, ".susde");

        SubstrateReactive.Config memory c = SubstrateReactive.Config({
            originChainId: 11155111,
            destChainId: 1301,
            beacon: vm.parseJsonAddress(org, ".navBeacon"),
            poolManager: vm.parseJsonAddress(dst, ".poolManager"),
            poolId: vm.parseJsonBytes32(dst, ".setup.enforcePoolId"),
            navReceiver: vm.parseJsonAddress(dst, ".oracle"),
            trigger: vm.parseJsonAddress(dst, ".rebaseTrigger"),
            maxPublicRebaseNavBps: demoMandate().maxPublicRebaseNavBps, // the mandate Setup.s.sol registered
            yieldIsCurrency1: susde > usde,
            debounceBlocks: vm.envOr("DEBOUNCE_BLOCKS", uint256(30)),
            initialRate: vm.parseJsonUint(org, ".rate"),
            initialRateTs: uint64(block.timestamp),
            capPerDay: 1e15 // = ReactiveNavOracle's cap in DeployTestnet.s.sol
        });

        address expected = vm.parseJsonAddress(dst, ".reactiveSender");
        vm.startBroadcast();
        (, address me,) = vm.readCallers();
        require(
            vm.computeCreateAddress(me, vm.getNonce(me)) == expected,
            "Lasna nonce moved since `make testnet`: the receivers expect another address; redeploy them"
        );
        SubstrateReactive rc = new SubstrateReactive{value: funding}(c, eV);
        vm.stopBroadcast();
        require(address(rc) == expected, "deployed at an unexpected address");

        string memory j = "reactive";
        vm.serializeUint(j, "chainId", block.chainid);
        string memory out = vm.serializeAddress(j, "substrateReactive", address(rc));
        vm.writeJson(out, "./deployments/reactive.json");
    }
}
