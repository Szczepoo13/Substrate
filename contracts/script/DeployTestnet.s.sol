// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC4626} from "@openzeppelin/contracts/interfaces/IERC4626.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";

import {DeployLib} from "./DeployLib.sol";
import {PoolFactory} from "../src/PoolFactory.sol";
import {MandateVault} from "../src/MandateVault.sol";
import {SubstrateMandateHook} from "../src/SubstrateMandateHook.sol";
import {IMandateHook} from "../src/interfaces/IMandateHook.sol";
import {IPoolFactory} from "../src/interfaces/IPoolFactory.sol";
import {SwapHelper} from "../src/test-only/SwapHelper.sol";
import {MockUSDe} from "../src/mocks/MockUSDe.sol";
import {MockSUSDe4626} from "../src/mocks/MockSUSDe4626.sol";
import {MockERC20Plain} from "../src/mocks/MockERC20Plain.sol";
import {NavBeacon} from "../src/reactive/NavBeacon.sol";
import {ReactiveNavOracle} from "../src/reactive/ReactiveNavOracle.sol";
import {RebaseTrigger} from "../src/reactive/RebaseTrigger.sol";

/// @notice Reactive callback proxies, from https://dev.reactive.network/origins-and-destinations (testnet table).
abstract contract ReactiveAddrs {
    address internal constant PROXY_SEPOLIA = 0xAa14d9Cd0f788Ca23d11805986C1d8bd035D23b4; // 11155111
    address internal constant PROXY_UNICHAIN_SEPOLIA = 0x775c9B990ADe401060B78D0e98684eEf8d2466C1; // 1301
    uint256 internal constant LASNA_CHAIN_ID = 5318007;
}

/// @notice ORIGIN (Ethereum Sepolia): mock USDe + mock sUSDe (ERC-4626, NAV ~1.2575) + NavBeacon.
///   forge script script/DeployTestnet.s.sol:DeployOrigin --rpc-url $SEPOLIA_RPC_URL --private-key $PRIVATE_KEY --broadcast
contract DeployOrigin is DeployLib {
    function run() external {
        require(block.chainid == 11155111, "run on Ethereum Sepolia");
        vm.startBroadcast();
        MockUSDe usde = new MockUSDe();
        MockSUSDe4626 susde = new MockSUSDe4626(usde);
        usde.mint(msg.sender, 1_257_500e18);
        usde.approve(address(susde), type(uint256).max);
        susde.deposit(1_000_000e18, msg.sender);
        usde.transfer(address(susde), 257_500e18); // NAV ~ 1.2575
        NavBeacon beacon = new NavBeacon(IERC4626(address(susde)));
        beacon.poke();
        vm.stopBroadcast();

        string memory j = "origin";
        vm.serializeUint(j, "chainId", block.chainid);
        vm.serializeAddress(j, "usde", address(usde));
        vm.serializeAddress(j, "susde4626", address(susde));
        vm.serializeUint(j, "rate", susde.convertToAssets(1e18));
        string memory out = vm.serializeAddress(j, "navBeacon", address(beacon));
        vm.writeJson(out, "./deployments/sepolia.json");
    }
}

/// @notice DESTINATION (Unichain Sepolia): mocks, ReactiveNavOracle + RebaseTrigger (Reactive callbacks), factory,
///         ENFORCE + SHADOW hooks with the vault implementation listed at genesis (a testnet can't warp 7 days).
///   forge script script/DeployTestnet.s.sol:DeployTestnet --rpc-url $UNICHAIN_SEPOLIA_RPC_URL --private-key $PRIVATE_KEY --broadcast --verify
///   then: DEPLOYMENTS=./deployments/unichain-sepolia.json forge script script/Setup.s.sol ... and script/Seed.s.sol
///   REACTIVE_SENDER: the address SubstrateReactive WILL have on Lasna (`make testnet` predicts it from the
///   deployer's Lasna nonce); the receivers accept callbacks only from it, and DeployReactive refuses to deploy
///   anywhere else.
contract DeployTestnet is DeployLib, ReactiveAddrs {
    IPoolManager pm;
    MockUSDe usde;
    MockERC20Plain susde;
    PoolFactory factory;
    MandateVault impl;
    SubstrateMandateHook enforce;
    SubstrateMandateHook shadow;
    ReactiveNavOracle oracle;
    RebaseTrigger trigger;
    SwapHelper swapper;
    address reactiveSender;

    function run() external {
        require(block.chainid == 1301, "run on Unichain Sepolia");
        pm = poolManagerFor(block.chainid);
        require(address(pm).code.length > 0, "PoolManager missing");
        require(CREATE2_DEPLOYER.code.length > 0, "CREATE2 deployer missing");
        _deploy(msg.sender);
        _write(msg.sender);
    }

    function _deploy(address deployer) internal {
        uint256 initialRate = vm.envOr("NAV_INITIAL_RATE", uint256(1.2575e18));
        uint256 callbackFunding = vm.envOr("CALLBACK_FUNDING_WEI", uint256(0.01 ether));
        reactiveSender = vm.envAddress("REACTIVE_SENDER");
        vm.startBroadcast();
        usde = new MockUSDe();
        susde = new MockERC20Plain("Mock Staked USDe (Unichain)", "sUSDe");
        factory = new PoolFactory(pm, deployer);
        impl = new MandateVault(pm, address(factory));
        bytes32 genesis = cloneCodehash(address(impl));
        enforce = deployHook(pm, address(factory), IMandateHook.Mode.ENFORCE, deployer, genesis, 0);
        shadow = deployHook(pm, address(factory), IMandateHook.Mode.SHADOW, deployer, genesis, 0);
        factory.wire(IMandateHook(address(enforce)), IMandateHook(address(shadow)), address(impl));
        oracle =
            new ReactiveNavOracle{value: callbackFunding}(PROXY_UNICHAIN_SEPOLIA, reactiveSender, initialRate, 1e15);
        trigger = new RebaseTrigger{
            value: callbackFunding
        }(PROXY_UNICHAIN_SEPOLIA, reactiveSender, IPoolFactory(address(factory)));
        swapper = new SwapHelper(pm);
        factory.setCurator(deployer, true);
        factory.setToken(address(usde), true);
        factory.setToken(address(susde), true);
        vm.stopBroadcast();
    }

    function _write(address deployer) internal {
        string memory j = "deploy";
        vm.serializeUint(j, "chainId", block.chainid);
        vm.serializeAddress(j, "poolManager", address(pm));
        vm.serializeAddress(j, "factory", address(factory));
        vm.serializeAddress(j, "enforceHook", address(enforce));
        vm.serializeAddress(j, "shadowHook", address(shadow));
        vm.serializeAddress(j, "vaultImpl", address(impl));
        vm.serializeAddress(j, "oracle", address(oracle));
        vm.serializeAddress(j, "rebaseTrigger", address(trigger));
        vm.serializeAddress(j, "callbackProxy", PROXY_UNICHAIN_SEPOLIA);
        vm.serializeAddress(j, "reactiveSender", reactiveSender);
        vm.serializeAddress(j, "swapHelper", address(swapper));
        vm.serializeAddress(j, "usde", address(usde));
        vm.serializeAddress(j, "susde", address(susde));
        string memory out = vm.serializeAddress(j, "deployer", deployer);
        // the rehearsal on an anvil fork writes elsewhere, so it never clobbers the live testnet's file
        vm.writeJson(out, vm.envOr("DEPLOYMENTS_OUT", string("./deployments/unichain-sepolia.json")));
    }
}
