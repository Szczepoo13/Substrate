// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {BaseHook} from "@openzeppelin/uniswap-hooks/src/base/BaseHook.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {SwapParams, ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary} from "@uniswap/v4-core/src/types/BeforeSwapDelta.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";

import {IMandateHook} from "./interfaces/IMandateHook.sol";
import {INavOracle} from "./interfaces/INavOracle.sol";
import {IPoolFactory} from "./interfaces/IPoolFactory.sol";
import {Mandate, Action, Reason, PriceMemory, Snapshot, Salts} from "./libraries/MandateTypes.sol";
import {LocalEma} from "./libraries/LocalEma.sol";
import {MandateLib} from "./libraries/MandateLib.sol";
import {PolicyLib} from "./libraries/PolicyLib.sol";

/// @title Substrate Mandate Hook
/// @notice Enforces a curator's mandate on every LP move by admitted vaults. Keeps a pool-local price memory
///         (EMA + previous-block close) and checks moves against an ERC-4626 NAV band.
/// @dev ENFORCE reverts with HookRejected on a mandate failure; SHADOW emits HookVerdict(false) and lets the move
///      through. Admission, salt, OWNER_EXIT-on-add and stacked ranges are enforced in BOTH modes. Swaps are never
///      blocked. A pool is closed (only admitted vaults provide liquidity) or open (LPs that aren't factory vaults add
///      and remove their own liquidity as on any pool; every factory vault is still checked), fixed at registration.
contract SubstrateMandateHook is BaseHook, IMandateHook {
    using StateLibrary for IPoolManager;
    using PoolIdLibrary for PoolKey;

    error BadMandate();
    error CooldownResetTooSoon();
    error AlreadyQueued();

    struct PoolConfig {
        Mandate m;
        bytes32 mandateHash;
        address curator;
        INavOracle oracle;
        bool yieldIsCurrency1;
        bool registered;
        bool open;
    }

    struct VaultState {
        int24 baseL;
        int24 baseU;
        int24 activeL;
        int24 activeU;
        uint64 lastActiveChange;
        uint64 lastCooldownReset;
    }

    /// @dev Values computed once per liquidity callback.
    struct Ctx {
        PoolId id;
        address vault;
        Action action;
        Snapshot s;
        int64 emaQ;
    }

    uint64 public constant IMPL_TIMELOCK = 7 days;
    /// @dev Gas the band read gets in beforeSwap. The oracles in this repo need about a third of it; an oracle that
    ///      needs more (or burns it) leaves the price memory unanchored for that step, as a stale one does.
    uint256 internal constant BAND_READ_GAS = 50_000;

    address public immutable factory;
    Mode public immutable mode;
    address public immutable owner;

    mapping(PoolId => PoolConfig) internal pools;
    mapping(PoolId => PriceMemory) internal mem;
    mapping(PoolId => mapping(address => bool)) public approved;
    mapping(bytes32 => uint64) public implActiveAt;
    mapping(PoolId => mapping(address => VaultState)) public vaultState;

    /// @param genesisCodehash Optional vault implementation listed at deployment (active immediately, before any
    ///        deposit exists). Every later implementation goes through the 7-day queue. 0 = none.
    constructor(IPoolManager _poolManager, address _factory, Mode _mode, address _owner, bytes32 genesisCodehash)
        BaseHook(_poolManager)
    {
        factory = _factory;
        mode = _mode;
        owner = _owner;
        if (genesisCodehash != bytes32(0)) {
            implActiveAt[genesisCodehash] = uint64(block.timestamp);
            emit ImplementationQueued(genesisCodehash, uint64(block.timestamp));
        }
    }

    function getHookPermissions() public pure override returns (Hooks.Permissions memory) {
        return Hooks.Permissions({
            beforeInitialize: true,
            afterInitialize: false,
            beforeAddLiquidity: true,
            afterAddLiquidity: false,
            beforeRemoveLiquidity: true,
            afterRemoveLiquidity: false,
            beforeSwap: true,
            afterSwap: false,
            beforeDonate: false,
            afterDonate: false,
            beforeSwapReturnDelta: false,
            afterSwapReturnDelta: false,
            afterAddLiquidityReturnDelta: false,
            afterRemoveLiquidityReturnDelta: false
        });
    }

    // ---------------------------------------------------------------- admin

    function registerPool(
        PoolKey calldata key,
        Mandate calldata m,
        address curator,
        INavOracle oracle,
        bool yieldIsC1,
        bool open
    ) external {
        if (msg.sender != factory) revert OnlyFactory();
        if (address(key.hooks) != address(this)) revert UnknownPool();
        PoolId id = key.toId();
        if (pools[id].registered) revert AlreadyRegistered();
        _validateMandate(m);
        bytes32 h = MandateLib.hash(m, oracle, yieldIsC1, open);
        pools[id] = PoolConfig(m, h, curator, oracle, yieldIsC1, true, open);
        emit PoolRegistered(id, curator, address(oracle), h, yieldIsC1, open);
    }

    function setVaultApproval(PoolId id, address vault, bool ok) external {
        if (msg.sender != pools[id].curator) revert OnlyCurator();
        approved[id][vault] = ok;
        emit VaultApproval(id, vault, ok);
    }

    /// @dev A hash already listed or queued is refused (R3): re-queueing would restart its 7 days for new vaults.
    function queueImplementation(bytes32 codehash) external {
        if (msg.sender != owner) revert OnlyOwner();
        if (implActiveAt[codehash] != 0) revert AlreadyQueued();
        uint64 at = uint64(block.timestamp) + IMPL_TIMELOCK;
        implActiveAt[codehash] = at;
        emit ImplementationQueued(codehash, at);
    }

    function removeImplementation(bytes32 codehash) external {
        if (msg.sender != owner) revert OnlyOwner();
        delete implActiveAt[codehash];
        emit ImplementationRemoved(codehash);
    }

    /// @notice Allocator rotation: the vault clears its own active cooldown, at most once per activeCooldown
    ///         (so rotation can add at most one extra active change per cooldown window).
    function resetCooldown(PoolId id) external {
        if (!_admitted(id, msg.sender)) revert OnlyVault();
        VaultState storage vs = vaultState[id][msg.sender];
        if (vs.lastCooldownReset != 0 && block.timestamp < vs.lastCooldownReset + pools[id].m.activeCooldown) {
            revert CooldownResetTooSoon();
        }
        vs.lastActiveChange = 0;
        vs.lastCooldownReset = uint64(block.timestamp);
        emit CooldownReset(id, msg.sender);
    }

    // ---------------------------------------------------------------- views

    function getMandate(PoolId id) external view returns (Mandate memory) {
        return pools[id].m;
    }

    function getOracle(PoolId id) external view returns (INavOracle) {
        return pools[id].oracle;
    }

    function getCurator(PoolId id) external view returns (address) {
        return pools[id].curator;
    }

    function mandateHash(PoolId id) external view returns (bytes32) {
        return pools[id].mandateHash;
    }

    function yieldIsCurrency1(PoolId id) external view returns (bool) {
        return pools[id].yieldIsCurrency1;
    }

    function admitted(PoolId id, address vault) external view returns (bool) {
        return _admitted(id, vault);
    }

    function isOpen(PoolId id) external view returns (bool) {
        return pools[id].open;
    }

    function priceMemory(PoolId id) external view returns (PriceMemory memory) {
        return mem[id];
    }

    function bandOf(PoolId id) public view returns (int24 bandLo, int24 bandHi, int24 navTick, bool fresh) {
        PoolConfig storage c = pools[id];
        if (!c.registered) revert UnknownPool();
        uint256 r = c.oracle.rate();
        (bandLo, bandHi, navTick) = MandateLib.toPoolTicks(r, c.m.maxDiscountBps, c.m.premiumTolBps, c.yieldIsCurrency1);
        uint64 lu = c.oracle.lastUpdate();
        fresh = lu >= block.timestamp || block.timestamp - lu <= c.m.maxOracleAge;
    }

    function snapshot(PoolId id) external view returns (Snapshot memory s) {
        (s,) = _snapshot(id);
    }

    function positionValue(PoolId id, uint128 liquidity, int24 tickLower, int24 tickUpper)
        external
        view
        returns (uint256)
    {
        (, int64 emaQ) = _snapshot(id);
        return PolicyLib.value(_emaSqrtPrice(emaQ), liquidity, tickLower, tickUpper);
    }

    // ---------------------------------------------------------------- hooks

    function _beforeInitialize(address sender, PoolKey calldata key, uint160 sqrtPriceX96)
        internal
        override
        returns (bytes4)
    {
        if (sender != factory) revert OnlyFactory();
        PoolId id = key.toId();
        if (!pools[id].registered) revert UnknownPool();
        int24 tick = TickMath.getTickAtSqrtPrice(sqrtPriceX96);
        mem[id] = PriceMemory({
            emaQ: int64(int256(tick) << 32),
            prevCloseTick: tick,
            lastTs: uint32(block.timestamp),
            lastBlock: uint64(block.number)
        });
        return this.beforeInitialize.selector;
    }

    /// @dev Must never revert: oracle reads go through a try on an external self-call, math is clamped.
    function _beforeSwap(address, PoolKey calldata key, SwapParams calldata, bytes calldata)
        internal
        override
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        PoolId id = key.toId();
        PriceMemory memory mm = mem[id];
        if (mm.lastBlock != block.number) {
            (, int24 tick,,) = poolManager.getSlot0(id);
            Mandate storage m = pools[id].m;
            LocalEma.Params memory p = LocalEma.Params(m.emaTauSec, m.maxMovePerSecQ, false, 0, 0);
            try this.bandOf{gas: BAND_READ_GAS}(id) returns (int24 lo, int24 hi, int24, bool fresh) {
                if (fresh) (p.anchored, p.bandLo, p.bandHi) = (true, lo, hi);
            } catch {}
            mem[id] = PriceMemory({
                emaQ: LocalEma.step(mm, tick, block.timestamp, p),
                prevCloseTick: tick,
                lastTs: uint32(block.timestamp),
                lastBlock: uint64(block.number)
            });
        }
        return (this.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, 0);
    }

    function _beforeAddLiquidity(
        address sender,
        PoolKey calldata key,
        ModifyLiquidityParams calldata p,
        bytes calldata hookData
    ) internal override returns (bytes4) {
        PoolId id = key.toId();
        if (!_admitted(id, sender)) {
            // an open pool: an LP that isn't a factory vault adds its own money, outside the mandate
            if (_outsider(id, sender)) return this.beforeAddLiquidity.selector;
            revert NotAdmitted();
        }
        (bool validAction, Action action) = _decodeAction(hookData);
        if (p.salt != Salts.BASE && p.salt != Salts.ACTIVE) revert BadSalt();
        if (!validAction || action == Action.OWNER_EXIT) {
            revert HookRejected(uint8(Reason.BAD_ACTION), 0, 0, 0, 0, 0, 0);
        }

        Ctx memory c;
        c.id = id;
        c.vault = sender;
        c.action = action;
        (c.s, c.emaQ) = _snapshot(id);

        (bool ok, Reason reason) = _priceChecks(c.s, c.emaQ, pools[id].m);
        if (ok) {
            (ok, reason) = p.salt == Salts.BASE ? _checkBaseAdd(c, p) : _checkActiveAdd(c, p);
        }
        if (ok) (ok, reason) = _checkValue(c, p);
        // R9: a second range while the recorded one still holds liquidity is refused in both modes, whichever rule
        // failed first; otherwise the twin would record the new range and lose track of the live one
        if (!ok && mode == Mode.SHADOW && _stacked(c, p)) reason = Reason.RANGE_STACKED;
        _verdict(c, ok, reason);
        _record(c, p);
        return this.beforeAddLiquidity.selector;
    }

    function _beforeRemoveLiquidity(
        address sender,
        PoolKey calldata key,
        ModifyLiquidityParams calldata p,
        bytes calldata hookData
    ) internal override returns (bytes4) {
        (bool validAction, Action action) = _decodeAction(hookData);
        // I2: the owner's exit never reads the oracle and is never checked.
        if (validAction && action == Action.OWNER_EXIT) return this.beforeRemoveLiquidity.selector;
        // poke / fee collection
        if (p.liquidityDelta == 0) return this.beforeRemoveLiquidity.selector;

        PoolId id = key.toId();
        if (!_admitted(id, sender)) {
            if (_outsider(id, sender)) return this.beforeRemoveLiquidity.selector;
            revert NotAdmitted();
        }
        if (p.salt != Salts.BASE && p.salt != Salts.ACTIVE) revert BadSalt();
        if (!validAction) revert HookRejected(uint8(Reason.BAD_ACTION), 0, 0, 0, 0, 0, 0);

        Ctx memory c;
        c.id = id;
        c.vault = sender;
        c.action = action;
        (c.s, c.emaQ) = _snapshot(id);

        bool ok = true;
        Reason reason;
        if (p.salt == Salts.ACTIVE) {
            (ok, reason) = _priceChecks(c.s, c.emaQ, pools[id].m);
        } else {
            if (action != Action.REBASE) (ok, reason) = (false, Reason.BAD_ACTION);
            if (ok) (ok, reason) = _checkValue(c, p);
        }
        _verdict(c, ok, reason);
        return this.beforeRemoveLiquidity.selector;
    }

    // ---------------------------------------------------------------- checks

    function _priceChecks(Snapshot memory s, int64 emaQ, Mandate storage m) internal view returns (bool, Reason) {
        if (!s.oracleFresh) return (false, Reason.ORACLE_STALE);
        if (s.tick < s.bandLo || s.tick >= s.bandHi) return (false, Reason.OUT_OF_BAND);
        // compare in Q32.32 so a fractional EMA isn't rounded in the attacker's favour
        if (PolicyLib.absDiff(int256(s.prevClose) << 32, int256(emaQ)) > uint256(m.maxExecDeviationBps) << 32) {
            return (false, Reason.EXEC_DEVIATION);
        }
        if (PolicyLib.absDiff(s.tick, s.prevClose) > m.maxIntraBlockBps) return (false, Reason.INTRA_BLOCK);
        return (true, Reason.ORACLE_STALE);
    }

    function _checkBaseAdd(Ctx memory c, ModifyLiquidityParams calldata p) internal view returns (bool, Reason) {
        Mandate storage m = pools[c.id].m;
        if (c.action != Action.REBASE) return (false, Reason.BAD_ACTION);
        if (p.tickLower > c.s.bandLo - m.baseDriftTicks || p.tickUpper < c.s.bandHi + m.baseDriftTicks) {
            return (false, Reason.BASE_COVERAGE);
        }
        VaultState storage vs = vaultState[c.id][c.vault];
        if (
            (p.tickLower != vs.baseL || p.tickUpper != vs.baseU)
                && _liq(c.id, c.vault, vs.baseL, vs.baseU, Salts.BASE) != 0
        ) return (false, Reason.RANGE_STACKED);
        return (true, Reason.ORACLE_STALE);
    }

    function _checkActiveAdd(Ctx memory c, ModifyLiquidityParams calldata p) internal view returns (bool, Reason) {
        Mandate storage m = pools[c.id].m;
        int24 lo = _min3(c.s.tick, LocalEma.floorTick(c.emaQ), c.s.navTick) - m.activeMarginTicks;
        int24 hi = _max3(c.s.tick, LocalEma.ceilTick(c.emaQ), c.s.navTick) + m.activeMarginTicks;
        if (!(p.tickLower <= lo && p.tickUpper > hi)) return (false, Reason.NOT_CONTAINED);

        int24 width = p.tickUpper - p.tickLower;
        if (width < m.minActiveWidth || width > m.maxActiveWidth) return (false, Reason.WIDTH);

        VaultState storage vs = vaultState[c.id][c.vault];
        bool sameRange = p.tickLower == vs.activeL && p.tickUpper == vs.activeU;
        if (!sameRange && _liq(c.id, c.vault, vs.activeL, vs.activeU, Salts.ACTIVE) != 0) {
            return (false, Reason.RANGE_STACKED);
        }
        if (!(c.action == Action.REBASE && sameRange) && block.timestamp < vs.lastActiveChange + m.activeCooldown) {
            return (false, Reason.COOLDOWN);
        }
        return (true, Reason.ORACLE_STALE);
    }

    /// @dev Ratio and cap on POST-operation liquidity: the hook sees the state before the change.
    function _checkValue(Ctx memory c, ModifyLiquidityParams calldata p) internal view returns (bool, Reason) {
        Mandate storage m = pools[c.id].m;
        uint160 sqrtP = _emaSqrtPrice(c.emaQ);
        uint256 baseVal = _postValue(c, Salts.BASE, p, sqrtP);
        uint256 activeVal = _postValue(c, Salts.ACTIVE, p, sqrtP);
        if (activeVal * m.maxActiveRatio > baseVal) return (false, Reason.RATIO);
        if (baseVal + activeVal > m.maxLpValue) return (false, Reason.CAP);
        return (true, Reason.ORACLE_STALE);
    }

    /// @dev Value of the vault's `salt` position after this operation. The modified salt uses the range in `p`.
    function _postValue(Ctx memory c, bytes32 salt, ModifyLiquidityParams calldata p, uint160 sqrtP)
        internal
        view
        returns (uint256)
    {
        int24 l;
        int24 u;
        if (p.salt == salt) {
            (l, u) = (p.tickLower, p.tickUpper);
        } else {
            VaultState storage vs = vaultState[c.id][c.vault];
            (l, u) = salt == Salts.BASE ? (vs.baseL, vs.baseU) : (vs.activeL, vs.activeU);
        }
        if (l >= u) return 0;
        int256 liq = int256(uint256(_liq(c.id, c.vault, l, u, salt)));
        if (p.salt == salt) liq += p.liquidityDelta;
        if (liq <= 0) return 0;
        return PolicyLib.value(sqrtP, uint128(uint256(liq)), l, u);
    }

    // ---------------------------------------------------------------- internals

    /// @dev A stacked range is refused in both modes (R9): the twin would otherwise overwrite its record of the older
    ///      range and lose track of it.
    function _verdict(Ctx memory c, bool ok, Reason reason) internal {
        if (!ok && (mode == Mode.ENFORCE || reason == Reason.RANGE_STACKED)) {
            revert HookRejected(uint8(reason), c.s.tick, c.s.prevClose, c.s.ema, c.s.navTick, c.s.bandLo, c.s.bandHi);
        }
        emit HookVerdict(c.id, c.vault, ok, ok ? 0 : uint8(reason), c.s.tick, c.s.prevClose, c.s.ema, c.s.navTick);
    }

    function _record(Ctx memory c, ModifyLiquidityParams calldata p) internal {
        VaultState storage vs = vaultState[c.id][c.vault];
        if (p.salt == Salts.BASE) {
            (vs.baseL, vs.baseU) = (p.tickLower, p.tickUpper);
        } else if (p.tickLower != vs.activeL || p.tickUpper != vs.activeU) {
            (vs.activeL, vs.activeU) = (p.tickLower, p.tickUpper);
            vs.lastActiveChange = uint64(block.timestamp);
        }
    }

    function _snapshot(PoolId id) internal view returns (Snapshot memory s, int64 emaQ) {
        PoolConfig storage cfg = pools[id];
        (, s.tick,,) = poolManager.getSlot0(id);
        (s.bandLo, s.bandHi, s.navTick, s.oracleFresh) = bandOf(id);
        PriceMemory memory mm = mem[id];
        if (mm.lastBlock == block.number) {
            s.prevClose = mm.prevCloseTick;
            emaQ = mm.emaQ;
        } else {
            // lazy view: exactly what _beforeSwap would write on the first swap of this block
            s.prevClose = s.tick;
            emaQ = LocalEma.step(
                mm,
                s.tick,
                block.timestamp,
                LocalEma.Params(cfg.m.emaTauSec, cfg.m.maxMovePerSecQ, s.oracleFresh, s.bandLo, s.bandHi)
            );
        }
        s.ema = LocalEma.floorTick(emaQ);
    }

    function _admitted(PoolId id, address v) internal view returns (bool) {
        if (!approved[id][v]) return false;
        uint64 at = implActiveAt[v.codehash];
        if (at == 0 || block.timestamp < at) return false;
        return IPoolFactory(factory).isVault(v);
    }

    /// @dev The add's range differs from the one recorded for that salt, and the recorded one still holds liquidity.
    function _stacked(Ctx memory c, ModifyLiquidityParams calldata p) internal view returns (bool) {
        VaultState storage vs = vaultState[c.id][c.vault];
        (int24 l, int24 u) = p.salt == Salts.BASE ? (vs.baseL, vs.baseU) : (vs.activeL, vs.activeU);
        return (p.tickLower != l || p.tickUpper != u) && _liq(c.id, c.vault, l, u, p.salt) != 0;
    }

    /// @dev Only in an open pool, and never a factory vault: a revoked or unapproved vault stays refused (the curator's
    ///      kill switch), it is not waved through as an outside LP.
    function _outsider(PoolId id, address v) internal view returns (bool) {
        return pools[id].open && !IPoolFactory(factory).isVault(v);
    }

    function _liq(PoolId id, address vault, int24 l, int24 u, bytes32 salt) internal view returns (uint128 liq) {
        if (l >= u) return 0;
        (liq,,) = poolManager.getPositionInfo(id, vault, l, u, salt);
    }

    function _emaSqrtPrice(int64 emaQ) internal pure returns (uint160) {
        return TickMath.getSqrtPriceAtTick(LocalEma.floorTick(emaQ));
    }

    function _decodeAction(bytes calldata hookData) internal pure returns (bool, Action) {
        if (hookData.length != 32) return (false, Action.REBALANCE);
        uint256 a = abi.decode(hookData, (uint256));
        if (a > uint256(type(Action).max)) return (false, Action.REBALANCE);
        return (true, Action(a));
    }

    function _validateMandate(Mandate calldata m) internal pure {
        int24 bandWidth = int24(uint24(m.maxDiscountBps)) + int24(uint24(m.premiumTolBps));
        if (
            m.maxActiveRatio == 0 || m.emaTauSec == 0 || m.minActiveWidth <= 0 || m.minActiveWidth > m.maxActiveWidth
                || m.maxActiveWidth > bandWidth + 2 * m.baseDriftTicks || m.baseDriftTicks < 0
                || m.activeMarginTicks < 0
        ) revert BadMandate();
    }

    function _min3(int24 a, int24 b, int24 c) private pure returns (int24 r) {
        r = a < b ? a : b;
        if (c < r) r = c;
    }

    function _max3(int24 a, int24 b, int24 c) private pure returns (int24 r) {
        r = a > b ? a : b;
        if (c > r) r = c;
    }
}
