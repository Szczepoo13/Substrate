// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script} from "forge-std/Script.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {HookMiner} from "@uniswap/v4-periphery/src/utils/HookMiner.sol";
import {AddressConstants} from "hookmate/constants/AddressConstants.sol";

import {SubstrateMandateHook} from "../src/SubstrateMandateHook.sol";
import {IMandateHook} from "../src/interfaces/IMandateHook.sol";
import {Mandate} from "../src/libraries/MandateTypes.sol";

/// @notice Shared deploy helpers: per-chain PoolManager map, salt mining, demo mandate.
abstract contract DeployLib is Script {
    address internal constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    uint160 internal constant HOOK_FLAGS = uint160(
        Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_SWAP_FLAG | Hooks.BEFORE_ADD_LIQUIDITY_FLAG
            | Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG
    );

    /// @notice PoolManager per chain, from hookmate's installed AddressConstants (chain 1 = canonical, 1301 = Unichain Sepolia).
    function poolManagerFor(uint256 chainId) internal pure returns (IPoolManager) {
        return IPoolManager(AddressConstants.getPoolManagerAddress(chainId));
    }

    /// @notice Mines a CREATE2 salt whose address has exactly HOOK_FLAGS in the low 14 bits and doesn't start with 0x91.
    function mineHookSalt(bytes memory constructorArgs, uint256 startSalt)
        internal
        pure
        returns (address hookAddr, bytes32 salt)
    {
        bytes memory initCode = abi.encodePacked(type(SubstrateMandateHook).creationCode, constructorArgs);
        for (uint256 s = startSalt; s < startSalt + 400_000; ++s) {
            address a = HookMiner.computeAddress(CREATE2_DEPLOYER, s, initCode);
            if (uint160(a) & Hooks.ALL_HOOK_MASK == HOOK_FLAGS && uint160(a) >> 152 != 0x91) {
                return (a, bytes32(s));
            }
        }
        revert("no salt found");
    }

    function deployHook(
        IPoolManager pm,
        address factory,
        IMandateHook.Mode mode,
        address owner,
        bytes32 genesis,
        uint256 startSalt
    ) internal returns (SubstrateMandateHook h) {
        bytes memory args = abi.encode(pm, factory, mode, owner, genesis);
        (address expected, bytes32 salt) = mineHookSalt(args, startSalt);
        h = new SubstrateMandateHook{salt: salt}(pm, factory, mode, owner, genesis);
        require(address(h) == expected, "hook address mismatch");
    }

    function demoMandate() internal pure returns (Mandate memory) {
        return Mandate({
            maxDiscountBps: 30,
            premiumTolBps: 10,
            maxExecDeviationBps: 5,
            maxIntraBlockBps: 10,
            minActiveWidth: 30,
            maxActiveWidth: 60,
            activeMarginTicks: 5,
            activeCooldown: 4 hours,
            maxActiveRatio: 12,
            baseDriftTicks: 10,
            maxPublicRebaseNavBps: 5,
            maxOracleAge: 1 days,
            emaTauSec: 600,
            maxMovePerSecQ: uint32(1 << 31),
            maxLpValue: type(uint128).max
        });
    }

    function cloneCodehash(address impl) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(hex"363d3d373d3d3d363d73", impl, hex"5af43d82803e903d91602b57fd5bf3"));
    }
}
