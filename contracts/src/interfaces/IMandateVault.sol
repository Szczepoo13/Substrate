// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Plan} from "../libraries/MandateTypes.sol";

interface IMandateVault {
    event Deposited(uint256 a0, uint256 a1);
    event Withdrawn(uint16 bps, uint256 a0, uint256 a1);
    event ActiveSet(int24 L, int24 U, uint128 liq, int24 tick, int24 prevClose, int24 ema, int24 navTick);
    event BaseRebased(int24 L, int24 U, uint128 liq, address caller);
    /// @param action 0 = REBALANCE (allocator setActive), 2 = REBASE (rebaseBase, incl. public / Reactive triggers)
    event PolicyViolationRejected(
        uint8 reason, int24 tick, int24 prevClose, int24 ema, int24 navTick, int24 bandLo, int24 bandHi, uint8 action
    );
    event Migrated(address to);
    event MigrationReceived(address from);
    event AllocatorRotated(address from, address to);
    event OracleUpdateFailed(bytes reason);
    event CooldownResetFailed(bytes reason);

    function owner() external view returns (address);
    function allocator() external view returns (address);
    function poolKey() external view returns (PoolKey memory);

    function deposit(uint256 a0, uint256 a1) external;
    function receiveMigration() external;
    function setActive(Plan calldata plan) external;
    function rebaseBase() external;
    function needsRebase() external view returns (bool);
    function withdraw(uint16 bps) external;
    function migrateTo(address newVault, address expectedAllocator) external;
    function setAllocator(address a) external;
}
