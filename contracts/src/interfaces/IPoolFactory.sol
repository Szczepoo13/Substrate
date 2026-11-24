// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Mandate} from "../libraries/MandateTypes.sol";
import {INavOracle} from "./INavOracle.sol";

interface IPoolFactory {
    event MandatePoolCreated(PoolId enforceId, PoolId shadowId, address curator, bytes32 mandateHash);
    event VaultCreated(address vault, PoolId id, address owner, address allocator);

    function isVault(address vault) external view returns (bool);

    function createMandatePool(address assetToken, address yieldToken, Mandate calldata m, INavOracle oracle)
        external
        returns (PoolKey memory enforceKey, PoolKey memory shadowKey);

    function createOpenMandatePool(address assetToken, address yieldToken, Mandate calldata m, INavOracle oracle)
        external
        returns (PoolKey memory enforceKey, PoolKey memory shadowKey);

    function createVault(PoolKey calldata key, address allocator) external returns (address vault);
}
