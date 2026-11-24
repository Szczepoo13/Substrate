// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TransientStateLibrary} from "@uniswap/v4-core/src/libraries/TransientStateLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {CustomRevert} from "@uniswap/v4-core/src/libraries/CustomRevert.sol";
import {LiquidityAmounts} from "@uniswap/v4-periphery/src/libraries/LiquidityAmounts.sol";
import {CurrencySettler} from "@openzeppelin/uniswap-hooks/src/utils/CurrencySettler.sol";
import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

import {IMandateVault} from "./interfaces/IMandateVault.sol";
import {IMandateHook} from "./interfaces/IMandateHook.sol";
import {INavOracle} from "./interfaces/INavOracle.sol";
import {IPoolFactory} from "./interfaces/IPoolFactory.sol";
import {Plan, Action, Mandate, Snapshot, Salts} from "./libraries/MandateTypes.sol";
import {PolicyLib} from "./libraries/PolicyLib.sol";

/// @title MandateVault (EIP-1167 clone)
/// @notice Holds one owner's inventory for one pool: a BASE position (salt 0) and an ACTIVE position (salt 1)
///         directly in PoolManager, plus idle ERC20 balances. The allocator can only move liquidity through the
///         hook's checks; only the owner can take tokens out, and the owner's exit is never checked.
/// @dev OWNER_EXIT is set ONLY in `withdraw` and `migrateTo` (trust assumption documented in docs/lp-interface.md).
contract MandateVault is IMandateVault, IUnlockCallback, Initializable, ReentrancyGuard {
    using StateLibrary for IPoolManager;
    using TransientStateLibrary for IPoolManager;
    using CurrencySettler for Currency;
    using PoolIdLibrary for PoolKey;
    using SafeERC20 for IERC20;

    error OnlyOwner();
    error OnlyAllocator();
    error OnlySelf();
    error OnlyPoolManager();
    error OnlyFactory();
    error NotAuthorized();
    error DeadlineExpired();
    error TickSlippage(int24 tick, int24 expected);
    error BadBps();
    error BadMigrationTarget();
    error NotVault();

    enum Kind {
        REBALANCE,
        REBASE,
        EXIT
    }

    uint256 internal constant ORACLE_UPDATE_GAS = 300_000;
    uint256 internal constant BPS = 10_000;
    /// @dev The REBASE re-add of the active position keeps 10 bps of headroom under the ratio so rounding can't fail it.
    uint256 internal constant RATIO_HEADROOM_BPS = 10;

    IPoolManager public immutable poolManager;
    address public immutable factory;

    address public owner;
    address public allocator;
    PoolKey internal _key;
    PoolId public poolId;
    INavOracle public oracle;
    IMandateHook public hook;

    int24 public baseL;
    int24 public baseU;
    int24 public activeL;
    int24 public activeU;

    modifier onlyOwner() {
        if (msg.sender != owner) revert OnlyOwner();
        _;
    }

    modifier onlySelf() {
        if (msg.sender != address(this)) revert OnlySelf();
        _;
    }

    constructor(IPoolManager _poolManager, address _factory) {
        poolManager = _poolManager;
        factory = _factory;
        _disableInitializers();
    }

    function initialize(
        address _owner,
        address _allocator,
        PoolKey calldata key,
        INavOracle _oracle,
        IMandateHook _hook
    ) external initializer {
        if (msg.sender != factory) revert OnlyFactory();
        owner = _owner;
        allocator = _allocator;
        _key = key;
        poolId = key.toId();
        oracle = _oracle;
        hook = _hook;
    }

    // ---------------------------------------------------------------- views

    function poolKey() external view returns (PoolKey memory) {
        return _key;
    }

    function positions() external view returns (uint128 baseLiq, uint128 activeLiq) {
        baseLiq = _liq(baseL, baseU, Salts.BASE);
        activeLiq = _liq(activeL, activeU, Salts.ACTIVE);
    }

    function needsRebase() public view returns (bool) {
        if (_liq(baseL, baseU, Salts.BASE) == 0) return true;
        (int24 bandLo, int24 bandHi,,) = hook.bandOf(poolId);
        return !(baseL <= bandLo && baseU >= bandHi);
    }

    /// @notice Decodes a hook rejection: WrappedError(target == hook_, ..., reason = HookRejected(...), ...).
    /// @return ok false for anything else (vault errors, unknown errors, other targets).
    function decodeRejection(bytes memory r, address hook_)
        public
        pure
        returns (
            bool ok,
            uint8 reason,
            int24 tick,
            int24 prevClose,
            int24 ema,
            int24 navTick,
            int24 bandLo,
            int24 bandHi
        )
    {
        if (r.length < 4 || bytes4(r) != CustomRevert.WrappedError.selector) {
            return (false, 0, 0, 0, 0, 0, 0, 0);
        }
        (address target,, bytes memory inner,) = abi.decode(_tail(r), (address, bytes4, bytes, bytes));
        if (target != hook_ || inner.length < 4 || bytes4(inner) != IMandateHook.HookRejected.selector) {
            return (false, 0, 0, 0, 0, 0, 0, 0);
        }
        (reason, tick, prevClose, ema, navTick, bandLo, bandHi) =
            abi.decode(_tail(inner), (uint8, int24, int24, int24, int24, int24, int24));
        ok = true;
    }

    // ---------------------------------------------------------------- owner

    function deposit(uint256 a0, uint256 a1) external onlyOwner {
        if (a0 > 0) IERC20(Currency.unwrap(_key.currency0)).safeTransferFrom(msg.sender, address(this), a0);
        if (a1 > 0) IERC20(Currency.unwrap(_key.currency1)).safeTransferFrom(msg.sender, address(this), a1);
        emit Deposited(a0, a1);
    }

    function receiveMigration() external {
        if (!IPoolFactory(factory).isVault(msg.sender)) revert NotVault();
        if (IMandateVault(msg.sender).owner() != owner) revert BadMigrationTarget();
        emit MigrationReceived(msg.sender);
    }

    function withdraw(uint16 bps) external onlyOwner nonReentrant {
        if (bps == 0 || bps > BPS) revert BadBps();
        _tryOracleUpdate();
        (uint256 a0, uint256 a1) = _exit(bps, owner);
        emit Withdrawn(bps, a0, a1);
    }

    function migrateTo(address newVault, address expectedAllocator) external onlyOwner nonReentrant {
        if (newVault == address(this) || !IPoolFactory(factory).isVault(newVault)) revert BadMigrationTarget();
        IMandateVault nv = IMandateVault(newVault);
        PoolKey memory k = nv.poolKey();
        // the same pool (R10): capital under a mandate can't be migrated onto the unprotected twin or another pool
        if (
            PoolId.unwrap(k.toId()) != PoolId.unwrap(poolId) || nv.owner() != owner
                || nv.allocator() != expectedAllocator
        ) revert BadMigrationTarget();
        _tryOracleUpdate();
        _exit(uint16(BPS), newVault);
        nv.receiveMigration();
        emit Migrated(newVault);
    }

    /// @dev A real rotation resets the active cooldown, so the new allocator may act at once. Re-setting the same
    ///      address is a no-op, and the hook allows one reset per activeCooldown: rotation can add at most ONE extra
    ///      active change per cooldown window (documented in KNOWN_LIMITATIONS C15).
    function setAllocator(address a) external onlyOwner {
        address old = allocator;
        if (a == old) return;
        emit AllocatorRotated(old, a);
        allocator = a;
        try hook.resetCooldown(poolId) {}
        catch (bytes memory r) {
            emit CooldownResetFailed(r);
        }
    }

    // ---------------------------------------------------------------- allocator

    /// @notice Soft reject: a mandate failure emits PolicyViolationRejected and the tx succeeds.
    ///         Vault errors (deadline, slippage) and unknown errors revert.
    function setActive(Plan calldata plan) external nonReentrant {
        if (msg.sender != allocator) revert OnlyAllocator();
        if (block.timestamp > plan.deadline) revert DeadlineExpired();
        (, int24 tick,,) = poolManager.getSlot0(poolId);
        if (PolicyLib.absDiff(tick, plan.expectedTick) > plan.maxTickSlippage) {
            revert TickSlippage(tick, plan.expectedTick);
        }
        _tryOracleUpdate();
        try this.executeRebalance(plan) {
            Snapshot memory s = hook.snapshot(poolId);
            emit ActiveSet(plan.tickLower, plan.tickUpper, plan.liquidity, s.tick, s.prevClose, s.ema, s.navTick);
        } catch (bytes memory r) {
            _onReject(r, Action.REBALANCE);
        }
    }

    function rebaseBase() external nonReentrant {
        if (msg.sender != owner && msg.sender != allocator) {
            if (!needsRebase()) revert NotAuthorized();
            (, int24 tick,,) = poolManager.getSlot0(poolId);
            (,, int24 navTick,) = hook.bandOf(poolId);
            Mandate memory m = hook.getMandate(poolId);
            if (PolicyLib.absDiff(tick, navTick) > m.maxPublicRebaseNavBps) revert NotAuthorized();
        }
        _tryOracleUpdate();
        try this.executeRebase() returns (uint128 baseLiq) {
            emit BaseRebased(baseL, baseU, baseLiq, msg.sender);
        } catch (bytes memory r) {
            _onReject(r, Action.REBASE);
        }
    }

    // ---------------------------------------------------------------- self-calls (inside try)

    function executeRebalance(Plan calldata plan) external onlySelf {
        poolManager.unlock(abi.encode(Kind.REBALANCE, abi.encode(plan)));
    }

    function executeRebase() external onlySelf returns (uint128 baseLiq) {
        bytes memory ret = poolManager.unlock(abi.encode(Kind.REBASE, bytes("")));
        baseLiq = abi.decode(ret, (uint128));
    }

    // ---------------------------------------------------------------- unlock

    function unlockCallback(bytes calldata data) external returns (bytes memory ret) {
        if (msg.sender != address(poolManager)) revert OnlyPoolManager();
        (Kind kind, bytes memory payload) = abi.decode(data, (Kind, bytes));
        if (kind == Kind.REBALANCE) {
            _rebalance(abi.decode(payload, (Plan)));
        } else if (kind == Kind.REBASE) {
            ret = abi.encode(_rebase());
        } else {
            _removeShare(abi.decode(payload, (uint16)));
        }
        _settleAll();
    }

    function _rebalance(Plan memory plan) internal {
        bytes memory hd = abi.encode(uint256(Action.REBALANCE));
        _pokeAll(hd);
        uint128 aLiq = _liq(activeL, activeU, Salts.ACTIVE);
        if (aLiq > 0) _modify(activeL, activeU, -int256(uint256(aLiq)), Salts.ACTIVE, hd);
        if (plan.liquidity > 0) {
            _modify(plan.tickLower, plan.tickUpper, int256(uint256(plan.liquidity)), Salts.ACTIVE, hd);
        }
        (activeL, activeU) = (plan.tickLower, plan.tickUpper);
    }

    function _rebase() internal returns (uint128 baseLiq) {
        bytes memory hd = abi.encode(uint256(Action.REBASE));
        _pokeAll(hd);

        // 2. remove the active position, remember it
        uint128 aLiq = _liq(activeL, activeU, Salts.ACTIVE);
        if (aLiq > 0) _modify(activeL, activeU, -int256(uint256(aLiq)), Salts.ACTIVE, hd);
        // 3. remove the old base
        uint128 oldBase = _liq(baseL, baseU, Salts.BASE);
        if (oldBase > 0) _modify(baseL, baseU, -int256(uint256(oldBase)), Salts.BASE, hd);

        // 4. new base = band +- drift, funded from idle minus what the active re-add needs
        Mandate memory m = hook.getMandate(poolId);
        Funds memory f = _funds(aLiq);
        (int24 bandLo, int24 bandHi,,) = hook.bandOf(poolId);
        (int24 nL, int24 nU) = (bandLo - m.baseDriftTicks, bandHi + m.baseDriftTicks);
        // base gets r/(r+1) of what is not reserved; the rest stays idle so the allocator can fund an active range
        uint256 r = m.maxActiveRatio;
        baseLiq = LiquidityAmounts.getLiquidityForAmounts(
            f.sqrtP,
            TickMath.getSqrtPriceAtTick(nL),
            TickMath.getSqrtPriceAtTick(nU),
            (f.av0 > f.r0 ? f.av0 - f.r0 : 0) * r / (r + 1),
            (f.av1 > f.r1 ? f.av1 - f.r1 : 0) * r / (r + 1)
        );
        baseLiq = _capBase(baseLiq, nL, nU, m);
        if (baseLiq > 0) _modify(nL, nU, int256(uint256(baseLiq)), Salts.BASE, hd);
        (baseL, baseU) = (nL, nU);

        // 5. re-add the same active range, capped so the ratio holds
        if (aLiq > 0 && _activeStillContained(m)) {
            uint128 newA = _capActive(aLiq, baseLiq, m.maxActiveRatio, f);
            if (newA > 0) _modify(activeL, activeU, int256(uint256(newA)), Salts.ACTIVE, hd);
        }
    }

    struct Funds {
        uint160 sqrtP;
        uint256 av0;
        uint256 av1;
        uint256 r0; // reserved for the active re-add
        uint256 r1;
    }

    function _funds(uint128 aLiq) internal view returns (Funds memory f) {
        (f.sqrtP,,,) = poolManager.getSlot0(poolId);
        (f.av0, f.av1) = _available();
        (f.r0, f.r1) = PolicyLib.amounts(f.sqrtP, aLiq, activeL, activeU);
        (f.r0, f.r1) = (f.r0 + 1, f.r1 + 1); // adds round up
    }

    function _removeShare(uint16 bps) internal {
        bytes memory hd = abi.encode(uint256(Action.OWNER_EXIT));
        uint128 b = _liq(baseL, baseU, Salts.BASE);
        uint128 a = _liq(activeL, activeU, Salts.ACTIVE);
        uint256 rb = uint256(b) * bps / BPS;
        uint256 ra = uint256(a) * bps / BPS;
        if (rb > 0) _modify(baseL, baseU, -int256(rb), Salts.BASE, hd);
        if (ra > 0) _modify(activeL, activeU, -int256(ra), Salts.ACTIVE, hd);
    }

    // ---------------------------------------------------------------- internals

    /// @dev Removes `bps` of both positions with OWNER_EXIT and sends what was removed plus `bps` of idle to `to`.
    function _exit(uint16 bps, address to) internal returns (uint256 a0, uint256 a1) {
        IERC20 t0 = IERC20(Currency.unwrap(_key.currency0));
        IERC20 t1 = IERC20(Currency.unwrap(_key.currency1));
        uint256 i0 = t0.balanceOf(address(this));
        uint256 i1 = t1.balanceOf(address(this));
        poolManager.unlock(abi.encode(Kind.EXIT, abi.encode(bps)));
        uint256 b0 = t0.balanceOf(address(this));
        uint256 b1 = t1.balanceOf(address(this));
        a0 = (b0 - i0) + i0 * bps / BPS;
        a1 = (b1 - i1) + i1 * bps / BPS;
        if (a0 > 0) t0.safeTransfer(to, a0);
        if (a1 > 0) t1.safeTransfer(to, a1);
    }

    struct Rejection {
        bool ok;
        uint8 reason;
        int24 tick;
        int24 prevClose;
        int24 ema;
        int24 navTick;
        int24 bandLo;
        int24 bandHi;
    }

    function _onReject(bytes memory r, Action action) internal {
        Rejection memory x = _decodeRejection(r);
        if (!x.ok) {
            assembly ("memory-safe") {
                revert(add(r, 32), mload(r))
            }
        }
        emit PolicyViolationRejected(x.reason, x.tick, x.prevClose, x.ema, x.navTick, x.bandLo, x.bandHi, uint8(action));
    }

    function _decodeRejection(bytes memory r) internal view returns (Rejection memory x) {
        (x.ok, x.reason, x.tick, x.prevClose, x.ema, x.navTick, x.bandLo, x.bandHi) = decodeRejection(r, address(hook));
    }

    function _tryOracleUpdate() internal {
        try oracle.update{gas: ORACLE_UPDATE_GAS}() {}
        catch (bytes memory r) {
            emit OracleUpdateFailed(r);
        }
    }

    function _pokeAll(bytes memory hd) internal {
        if (_liq(baseL, baseU, Salts.BASE) > 0) _modify(baseL, baseU, 0, Salts.BASE, hd);
        if (_liq(activeL, activeU, Salts.ACTIVE) > 0) _modify(activeL, activeU, 0, Salts.ACTIVE, hd);
    }

    function _modify(int24 l, int24 u, int256 delta, bytes32 salt, bytes memory hd) internal {
        poolManager.modifyLiquidity(_key, ModifyLiquidityParams(l, u, delta, salt), hd);
    }

    function _settleAll() internal {
        _settle(_key.currency0);
        _settle(_key.currency1);
    }

    function _settle(Currency c) internal {
        int256 d = poolManager.currencyDelta(address(this), c);
        if (d < 0) c.settle(poolManager, address(this), uint256(-d), false);
        else if (d > 0) c.take(poolManager, address(this), uint256(d), false);
    }

    /// @dev Idle balance plus credits from removals earlier in this unlock.
    function _available() internal view returns (uint256 av0, uint256 av1) {
        av0 = _plus(IERC20(Currency.unwrap(_key.currency0)).balanceOf(address(this)), _key.currency0);
        av1 = _plus(IERC20(Currency.unwrap(_key.currency1)).balanceOf(address(this)), _key.currency1);
    }

    function _plus(uint256 bal, Currency c) internal view returns (uint256) {
        int256 d = poolManager.currencyDelta(address(this), c);
        if (d >= 0) return bal + uint256(d);
        uint256 debt = uint256(-d);
        return bal > debt ? bal - debt : 0;
    }

    /// @dev Keep base value under maxLpValue * r / (r + 1) (minus headroom) so base + active <= cap.
    function _capBase(uint128 liq, int24 l, int24 u, Mandate memory m) internal view returns (uint128) {
        if (liq == 0) return 0;
        uint256 v = hook.positionValue(poolId, liq, l, u);
        uint256 maxV = uint256(m.maxLpValue) * m.maxActiveRatio / (uint256(m.maxActiveRatio) + 1);
        maxV = maxV * (BPS - RATIO_HEADROOM_BPS) / BPS;
        if (v <= maxV) return liq;
        return uint128(uint256(liq) * maxV / v);
    }

    /// @dev Active liquidity for the REBASE re-add: limited by the reserve actually available and by the ratio.
    function _capActive(uint128 aLiq, uint128 baseLiq, uint16 r, Funds memory f) internal view returns (uint128) {
        uint256 l = aLiq;
        if (f.av0 < f.r0) l = l * f.av0 / f.r0;
        if (f.av1 < f.r1) l = l * f.av1 / f.r1;
        if (l == 0) return 0;
        uint256 baseVal = hook.positionValue(poolId, baseLiq, baseL, baseU);
        uint256 aVal = hook.positionValue(poolId, uint128(l), activeL, activeU);
        if (aVal * r > baseVal) {
            l = l * baseVal / (aVal * r);
        }
        l = l * (BPS - RATIO_HEADROOM_BPS) / BPS;
        return uint128(l);
    }

    /// @dev The hook re-checks containment on the REBASE re-add. If the old active range no longer contains
    ///      tick, EMA and NAV +- margin, skip the re-add (tokens stay idle) instead of failing the whole rebase.
    function _activeStillContained(Mandate memory m) internal view returns (bool) {
        Snapshot memory s = hook.snapshot(poolId);
        int24 lo = s.tick < s.ema ? s.tick : s.ema;
        if (s.navTick < lo) lo = s.navTick;
        int24 hi = s.tick > s.ema ? s.tick : s.ema + 1; // ema is floored; the hook uses its ceiling
        if (s.navTick > hi) hi = s.navTick;
        return activeL <= lo - m.activeMarginTicks && activeU > hi + m.activeMarginTicks;
    }

    function _liq(int24 l, int24 u, bytes32 salt) internal view returns (uint128 liq) {
        if (l >= u) return 0;
        (liq,,) = poolManager.getPositionInfo(poolId, address(this), l, u, salt);
    }

    function _tail(bytes memory b) private pure returns (bytes memory out) {
        out = new bytes(b.length - 4);
        for (uint256 i; i < out.length; ++i) {
            out[i] = b[i + 4];
        }
    }
}
