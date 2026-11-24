// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {IPoolFactory} from "./interfaces/IPoolFactory.sol";
import {IMandateHook} from "./interfaces/IMandateHook.sol";
import {INavOracle} from "./interfaces/INavOracle.sol";
import {Mandate} from "./libraries/MandateTypes.sol";
import {MandateLib} from "./libraries/MandateLib.sol";
import {MandateVault} from "./MandateVault.sol";

/// @title PoolFactory
/// @notice Creates an ENFORCE pool and its SHADOW twin with one mandate, and EIP-1167 vault clones.
/// @dev `createMandatePool` takes (assetToken, yieldToken) and sorts them; the yield token's side decides orientation.
contract PoolFactory is IPoolFactory {
    using PoolIdLibrary for PoolKey;

    error OnlyOwner();
    error OnlyCurator();
    error TokenNotAllowed();
    error AlreadyWired();
    error NotWired();
    error UnknownHook();

    uint24 public constant FEE = 100; // 1 bp
    int24 public constant TICK_SPACING = 1;

    IPoolManager public immutable poolManager;
    address public immutable owner;

    IMandateHook public enforceHook;
    IMandateHook public shadowHook;
    address public vaultImpl;

    mapping(address => bool) public curators;
    mapping(address => bool) public tokenAllowlist;
    mapping(address => bool) public isVault;

    event Wired(address enforceHook, address shadowHook, address vaultImpl);
    event CuratorSet(address curator, bool allowed);
    event TokenSet(address token, bool allowed);

    constructor(IPoolManager _poolManager, address _owner) {
        poolManager = _poolManager;
        owner = _owner;
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert OnlyOwner();
        _;
    }

    /// @notice One-time wiring: hooks and the vault implementation are deployed after the factory (they store it).
    function wire(IMandateHook _enforce, IMandateHook _shadow, address _vaultImpl) external onlyOwner {
        if (vaultImpl != address(0)) revert AlreadyWired();
        enforceHook = _enforce;
        shadowHook = _shadow;
        vaultImpl = _vaultImpl;
        emit Wired(address(_enforce), address(_shadow), _vaultImpl);
    }

    function setCurator(address c, bool ok) external onlyOwner {
        curators[c] = ok;
        emit CuratorSet(c, ok);
    }

    function setToken(address t, bool ok) external onlyOwner {
        tokenAllowlist[t] = ok;
        emit TokenSet(t, ok);
    }

    /// @notice A closed pool: only vaults the curator approved provide liquidity, so all of it is under the mandate.
    function createMandatePool(address assetToken, address yieldToken, Mandate calldata m, INavOracle oracle)
        external
        returns (PoolKey memory enforceKey, PoolKey memory shadowKey)
    {
        return _create(assetToken, yieldToken, m, oracle, false);
    }

    /// @notice An open pool: anyone may provide liquidity as on any v4 pool, and every vault this factory made is still
    ///         held to the mandate on every move. The mandate is for capital handed to an operator.
    function createOpenMandatePool(address assetToken, address yieldToken, Mandate calldata m, INavOracle oracle)
        external
        returns (PoolKey memory enforceKey, PoolKey memory shadowKey)
    {
        return _create(assetToken, yieldToken, m, oracle, true);
    }

    function _create(address assetToken, address yieldToken, Mandate calldata m, INavOracle oracle, bool open)
        internal
        returns (PoolKey memory enforceKey, PoolKey memory shadowKey)
    {
        if (!curators[msg.sender]) revert OnlyCurator();
        if (vaultImpl == address(0)) revert NotWired();
        if (!tokenAllowlist[assetToken] || !tokenAllowlist[yieldToken]) revert TokenNotAllowed();

        bool yieldIsCurrency1 = yieldToken > assetToken;
        (address c0, address c1) = yieldIsCurrency1 ? (assetToken, yieldToken) : (yieldToken, assetToken);
        enforceKey = PoolKey(Currency.wrap(c0), Currency.wrap(c1), FEE, TICK_SPACING, IHooks(address(enforceHook)));
        shadowKey = PoolKey(Currency.wrap(c0), Currency.wrap(c1), FEE, TICK_SPACING, IHooks(address(shadowHook)));

        enforceHook.registerPool(enforceKey, m, msg.sender, oracle, yieldIsCurrency1, open);
        shadowHook.registerPool(shadowKey, m, msg.sender, oracle, yieldIsCurrency1, open);

        uint160 sqrtP = MandateLib.sqrtPriceAtNav(oracle.rate(), yieldIsCurrency1);
        poolManager.initialize(enforceKey, sqrtP);
        poolManager.initialize(shadowKey, sqrtP);

        emit MandatePoolCreated(
            enforceKey.toId(), shadowKey.toId(), msg.sender, MandateLib.hash(m, oracle, yieldIsCurrency1, open)
        );
    }

    function createVault(PoolKey calldata key, address allocator) external returns (address vault) {
        IMandateHook h = IMandateHook(address(key.hooks));
        if (h != enforceHook && h != shadowHook) revert UnknownHook();
        PoolId id = key.toId();
        INavOracle oracle = h.getOracle(id);
        if (address(oracle) == address(0)) revert UnknownHook();

        vault = Clones.clone(vaultImpl);
        isVault[vault] = true;
        MandateVault(vault).initialize(msg.sender, allocator, key, oracle, h);
        emit VaultCreated(vault, id, msg.sender, allocator);
    }
}
