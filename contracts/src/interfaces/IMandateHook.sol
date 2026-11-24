// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Mandate, Snapshot, PriceMemory} from "../libraries/MandateTypes.sol";
import {INavOracle} from "./INavOracle.sol";

interface IMandateHook {
    enum Mode {
        ENFORCE,
        SHADOW
    }

    error HookRejected(uint8 reason, int24 tick, int24 prevClose, int24 ema, int24 navTick, int24 bandLo, int24 bandHi);
    error NotAdmitted();
    error BadSalt();
    error OnlyFactory();
    error OnlyCurator();
    error OnlyVault();
    error OnlyOwner();
    error UnknownPool();
    error AlreadyRegistered();

    event HookVerdict(
        PoolId indexed id,
        address indexed vault,
        bool approved,
        uint8 reason,
        int24 tick,
        int24 prevClose,
        int24 ema,
        int24 navTick
    );
    event PoolRegistered(
        PoolId indexed id, address curator, address oracle, bytes32 mandateHash, bool yieldIsCurrency1, bool open
    );
    event VaultApproval(PoolId indexed id, address indexed vault, bool approved);
    event ImplementationQueued(bytes32 codehash, uint64 activeAt);
    event ImplementationRemoved(bytes32 codehash);
    event CooldownReset(PoolId indexed id, address indexed vault);

    function mode() external view returns (Mode);
    function factory() external view returns (address);

    function registerPool(
        PoolKey calldata key,
        Mandate calldata m,
        address curator,
        INavOracle oracle,
        bool yieldIsCurrency1,
        bool open
    ) external;
    function setVaultApproval(PoolId id, address vault, bool approved) external;
    function queueImplementation(bytes32 codehash) external;
    function removeImplementation(bytes32 codehash) external;
    function resetCooldown(PoolId id) external;

    function getMandate(PoolId id) external view returns (Mandate memory);
    function getOracle(PoolId id) external view returns (INavOracle);
    function getCurator(PoolId id) external view returns (address);
    function admitted(PoolId id, address vault) external view returns (bool);

    /// @notice An open pool lets LPs that aren't factory vaults provide liquidity, outside the mandate.
    function isOpen(PoolId id) external view returns (bool);
    function priceMemory(PoolId id) external view returns (PriceMemory memory);

    /// @notice Band and NAV tick from the current oracle rate.
    function bandOf(PoolId id) external view returns (int24 bandLo, int24 bandHi, int24 navTick, bool fresh);

    /// @notice Everything a verdict would use right now (lazy EMA view, no write).
    function snapshot(PoolId id) external view returns (Snapshot memory);

    /// @notice Value of a position in token1 units at the EMA price (the same math the ratio/cap checks use).
    function positionValue(PoolId id, uint128 liquidity, int24 tickLower, int24 tickUpper)
        external
        view
        returns (uint256);
}
