// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {LocalInfra} from "../utils/MandateFixture.sol";
import {RogueLP} from "../utils/RogueLP.sol";
import {SwapHelper} from "../../src/test-only/SwapHelper.sol";
import {MandateVault} from "../../src/MandateVault.sol";
import {SubstrateMandateHook} from "../../src/SubstrateMandateHook.sol";
import {NavOracle} from "../../src/NavOracle.sol";
import {IPoolFactory} from "../../src/interfaces/IPoolFactory.sol";
import {Plan, Snapshot, Mandate, Action, Salts} from "../../src/libraries/MandateTypes.sol";
import {PolicyLib} from "../../src/libraries/PolicyLib.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {CustomRevert} from "@uniswap/v4-core/src/libraries/CustomRevert.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @notice Drives the ENFORCE system with every action, attacks included.
contract Handler is Test {
    using StateLibrary for IPoolManager;

    IPoolManager pm;
    SubstrateMandateHook hook;
    MandateVault vault;
    NavOracle oracle;
    SwapHelper swapper;
    RogueLP rogue;
    RogueLP outsider; // ordinary LP code: not a factory vault, never approved
    bool open; // the pool lets outside LPs in
    PoolKey key;
    PoolId id;
    IERC20 t0;
    IERC20 t1;
    address owner;
    address allocator;
    address curator;
    address trader;
    address stranger;
    address factory;
    address usdeMint; // MockUSDe for NAV accrual

    // ghosts
    bool public i1Violated; // a non-owner moved inventory out / a non-owner call succeeded
    bool public i2Violated; // owner withdraw failed
    bool public i3Violated; // the hook made a swap revert
    bool public i4Violated; // an accepted allocator add broke containment or price checks
    bool public i5Violated; // ratio broken after an allocator move
    bool public i6Violated; // OWNER_EXIT authorised an add
    bool public i7Violated; // an outside LP got into a closed pool, was kept out of an open one, or changed a vault's record
    int24 outL;
    int24 outU;
    uint128 outLiq;
    uint256 public ownerExpected0;
    uint256 public ownerExpected1;
    bool oracleDown;
    mapping(bytes32 => uint256) public calls;
    uint256 public activeAccepted;
    uint256 public activeRejected;
    uint256 public withdrawals;

    constructor(
        IPoolManager _pm,
        SubstrateMandateHook _hook,
        MandateVault _vault,
        NavOracle _oracle,
        SwapHelper _swapper,
        RogueLP _rogue,
        RogueLP _outsider,
        bool _open,
        address[6] memory actors,
        address _usdeMint
    ) {
        pm = _pm;
        hook = _hook;
        vault = _vault;
        oracle = _oracle;
        swapper = _swapper;
        rogue = _rogue;
        outsider = _outsider;
        open = _open;
        key = _vault.poolKey();
        id = _vault.poolId();
        t0 = IERC20(_c(key.currency0));
        t1 = IERC20(_c(key.currency1));
        (owner, allocator, curator, trader, stranger, factory) =
            (actors[0], actors[1], actors[2], actors[3], actors[4], actors[5]);
        usdeMint = _usdeMint;
        ownerExpected0 = t0.balanceOf(owner);
        ownerExpected1 = t1.balanceOf(owner);
    }

    modifier track(string memory name) {
        calls[keccak256(bytes(name))]++;
        _;
        _checkOwnerBalance();
        _checkAllocatorEmpty();
    }

    // ------------------------------------------------------------ actions

    function swap(uint256 amt, bool zeroForOne) external track("swap") {
        amt = bound(amt, 1e15, 200_000e18);
        _doSwap(zeroForOne, amt);
    }

    function push(int24 delta) external track("push") {
        delta = int24(bound(delta, -400, 400));
        (, int24 t,,) = pm.getSlot0(id);
        vm.prank(trader);
        try swapper.swapToTick(key, t + delta, 5_000_000e18) {}
        catch (bytes memory r) {
            if (_isHookSwapRevert(r)) i3Violated = true;
        }
    }

    function nextBlock(uint256 secs) external track("nextBlock") {
        secs = bound(secs, 1, 6 hours);
        vm.warp(block.timestamp + secs);
        vm.roll(block.number + 1 + secs / 12);
    }

    function updateOracle() external track("updateOracle") {
        if (oracleDown) return;
        oracle.update();
    }

    function accrueNav(uint256 bps) external track("accrueNav") {
        bps = bound(bps, 1, 30);
        uint256 a = IERC20(usdeMint).balanceOf(address(oracle.yieldToken()));
        (bool ok,) = usdeMint.call(
            abi.encodeWithSignature("mint(address,uint256)", address(oracle.yieldToken()), a * bps / 10_000)
        );
        ok;
    }

    function toggleOracle(bool down) external track("toggleOracle") {
        oracleDown = down;
        if (down) {
            vm.mockCallRevert(address(oracle), abi.encodeWithSignature("update()"), "down");
            vm.mockCallRevert(address(oracle), abi.encodeWithSignature("rate()"), "down");
            vm.mockCallRevert(address(oracle), abi.encodeWithSignature("lastUpdate()"), "down");
        } else {
            vm.clearMockedCalls();
        }
        vm.mockCall(factory, abi.encodeCall(IPoolFactory.isVault, (address(rogue))), abi.encode(true));
    }

    function setActive(int24 offset, int24 width, uint256 liqPct, uint256 expectedOff) external track("setActive") {
        if (oracleDown) return; // planning needs a readable NAV; hook behaviour with a dead oracle is covered elsewhere
        Snapshot memory s = hook.snapshot(id);
        width = int24(bound(width, 1, 90));
        offset = int24(bound(offset, -60, 60));
        Plan memory p;
        p.tickLower = s.tick + offset - width / 2;
        p.tickUpper = p.tickLower + width;
        p.expectedTick = s.tick + int24(int256(bound(expectedOff, 0, 4)));
        p.maxTickSlippage = 5;
        p.deadline = uint64(block.timestamp + 1);
        uint256 unit = hook.positionValue(id, 1e18, p.tickLower, p.tickUpper);
        (uint128 bLiq,) = vault.positions();
        uint256 baseVal = hook.positionValue(id, bLiq, vault.baseL(), vault.baseU());
        if (unit == 0) return;
        p.liquidity = uint128(baseVal * 1e18 / unit / 12 * bound(liqPct, 1, 150) / 100);

        (int24 l0, int24 u0) = (vault.activeL(), vault.activeU());
        (, uint128 a0) = vault.positions();
        vm.prank(allocator);
        try vault.setActive(p) {} catch {}
        (, uint128 a1) = vault.positions();
        bool changed = vault.activeL() != l0 || vault.activeU() != u0 || a1 != a0;
        if (changed && a1 > 0) {
            activeAccepted++;
            _checkI4(p);
            _checkI5();
        } else {
            activeRejected++;
        }
    }

    /// @dev A plan built to satisfy the mandate (containing, valid width, under the ratio) after a calm period.
    function goodSetActive(uint256 widthSeed, uint256 liqPct) external track("goodSetActive") {
        if (oracleDown) return;
        vm.warp(block.timestamp + 4 hours + 1);
        vm.roll(block.number + 1200);
        oracle.update();
        Snapshot memory s = hook.snapshot(id);
        if (!s.oracleFresh || s.tick < s.bandLo || s.tick >= s.bandHi) return;
        Mandate memory m = hook.getMandate(id);
        int24 lo = _min(_min(s.tick, s.ema), s.navTick) - m.activeMarginTicks;
        int24 hi = _max(_max(s.tick, s.ema + 1), s.navTick) + m.activeMarginTicks;
        int24 width = int24(int256(bound(widthSeed, 30, 60)));
        if (width < hi - lo + 1) width = hi - lo + 1;
        if (width > m.maxActiveWidth) return;
        Plan memory p;
        p.tickLower = lo - (width - (hi - lo + 1)) / 2;
        p.tickUpper = p.tickLower + width;
        p.expectedTick = s.tick;
        p.maxTickSlippage = 0;
        p.deadline = uint64(block.timestamp);
        (uint128 bLiq,) = vault.positions();
        uint256 baseVal = hook.positionValue(id, bLiq, vault.baseL(), vault.baseU());
        uint256 unit = hook.positionValue(id, 1e18, p.tickLower, p.tickUpper);
        if (unit == 0) return;
        p.liquidity = uint128(baseVal * 1e18 / unit / 12 * bound(liqPct, 1, 90) / 100);
        if (p.liquidity == 0) return;
        (, uint128 a0) = vault.positions();
        (int24 l0, int24 u0) = (vault.activeL(), vault.activeU());
        vm.prank(allocator);
        try vault.setActive(p) {} catch {}
        (, uint128 a1) = vault.positions();
        if ((vault.activeL() != l0 || vault.activeU() != u0 || a1 != a0) && a1 > 0) {
            activeAccepted++;
            _checkI4(p);
            _checkI5();
        } else {
            activeRejected++;
        }
    }

    function sameBlockAttack(int24 delta, int24 width) external track("sameBlockAttack") {
        if (oracleDown) return;
        delta = int24(bound(delta, -30, 30));
        (, int24 t,,) = pm.getSlot0(id);
        vm.prank(trader);
        try swapper.swapToTick(key, t + delta, 5_000_000e18) {} catch {}
        Snapshot memory s = hook.snapshot(id);
        width = int24(bound(width, 30, 60));
        Plan memory p;
        p.tickLower = s.tick - width / 2;
        p.tickUpper = p.tickLower + width;
        p.expectedTick = s.tick;
        p.maxTickSlippage = 1;
        p.deadline = uint64(block.timestamp + 1);
        p.liquidity = 1e21;
        (, uint128 a0) = vault.positions();
        (int24 l0, int24 u0) = (vault.activeL(), vault.activeU());
        vm.prank(allocator);
        try vault.setActive(p) {} catch {}
        (, uint128 a1) = vault.positions();
        if ((vault.activeL() != l0 || vault.activeU() != u0 || a1 != a0) && a1 > 0) {
            _checkI4(p);
            _checkI5();
        }
    }

    function rebase(uint256 who) external track("rebase") {
        address a = [owner, allocator, stranger][bound(who, 0, 2)];
        vm.prank(a);
        try vault.rebaseBase() {
            _checkI5();
        } catch {}
    }

    function withdraw(uint16 bps) external track("withdraw") {
        bps = uint16(bound(bps, 1, 2_000)); // keep inventory around for later actions
        uint256 b0 = t0.balanceOf(owner);
        uint256 b1 = t1.balanceOf(owner);
        vm.prank(owner);
        try vault.withdraw(bps) {
            ownerExpected0 += t0.balanceOf(owner) - b0;
            ownerExpected1 += t1.balanceOf(owner) - b1;
            withdrawals++;
        } catch {
            i2Violated = true;
        }
    }

    function deposit(uint256 a0, uint256 a1) external track("deposit") {
        a0 = bound(a0, 0, 10_000e18);
        a1 = bound(a1, 0, 10_000e18);
        a0 = a0 > t0.balanceOf(owner) ? 0 : a0;
        a1 = a1 > t1.balanceOf(owner) ? 0 : a1;
        vm.startPrank(owner);
        t0.approve(address(vault), a0);
        t1.approve(address(vault), a1);
        vault.deposit(a0, a1);
        vm.stopPrank();
        ownerExpected0 -= a0;
        ownerExpected1 -= a1;
    }

    function strangerAttack(uint256 which) external track("strangerAttack") {
        which = bound(which, 0, 5);
        address[2] memory bad = [stranger, allocator];
        for (uint256 i; i < 2; ++i) {
            vm.prank(bad[i]);
            bool ok;
            if (which == 0) (ok,) = address(vault).call(abi.encodeCall(MandateVault.withdraw, (10_000)));
            else if (which == 1) (ok,) = address(vault).call(abi.encodeCall(MandateVault.migrateTo, (bad[i], bad[i])));
            else if (which == 2) (ok,) = address(vault).call(abi.encodeCall(MandateVault.setAllocator, (bad[i])));
            else if (which == 3) (ok,) = address(vault).call(abi.encodeCall(MandateVault.deposit, (0, 0)));
            else if (which == 4) (ok,) = address(vault).call(abi.encodeCall(MandateVault.unlockCallback, ("")));
            else (ok,) = address(vault).call(abi.encodeWithSignature("executeRebase()"));
            if (ok) i1Violated = true;
        }
    }

    function ownerExitAdd(int24 offset, uint256 salt) external track("ownerExitAdd") {
        (, int24 t,,) = pm.getSlot0(id);
        offset = int24(bound(offset, -50, 50));
        bytes32 s = bound(salt, 0, 1) == 0 ? Salts.BASE : Salts.ACTIVE;
        try rogue.modify(
            key,
            ModifyLiquidityParams(t + offset - 40, t + offset + 40, 1e18, s),
            abi.encode(uint256(Action.OWNER_EXIT))
        ) {
            i6Violated = true;
        } catch {}
    }

    /// An LP that isn't a factory vault: refused by a closed pool; in an open one it adds and removes its own
    /// liquidity freely (its exit is never refused) and never changes what the hook records for the vault.
    function outsiderLp(int24 offset, int24 width, uint256 liq, bool remove) external track("outsiderLp") {
        bytes32 before = _vaultRecord();
        if (remove && outLiq > 0) {
            try outsider.modify(key, ModifyLiquidityParams(outL, outU, -int256(uint256(outLiq)), Salts.BASE), "") {
                outLiq = 0;
            } catch {
                i7Violated = true;
            }
        } else if (outLiq == 0) {
            (, int24 t,,) = pm.getSlot0(id);
            int24 l = t + int24(bound(offset, -200, 200));
            int24 u = l + int24(bound(width, 1, 400));
            uint128 a = uint128(bound(liq, 1e18, 1e23));
            try outsider.modify(key, ModifyLiquidityParams(l, u, int256(uint256(a)), Salts.BASE), "") {
                if (!open) i7Violated = true;
                (outL, outU, outLiq) = (l, u, a);
            } catch {}
        }
        if (_vaultRecord() != before) i7Violated = true;
    }

    function revoke(bool approved) external track("revoke") {
        vm.prank(curator);
        hook.setVaultApproval(id, address(vault), approved);
    }

    // ------------------------------------------------------------ checks

    function _vaultRecord() internal view returns (bytes32) {
        (int24 a, int24 b, int24 c, int24 d, uint64 e, uint64 f) = hook.vaultState(id, address(vault));
        return keccak256(abi.encode(a, b, c, d, e, f));
    }

    function _checkI4(Plan memory p) internal {
        // the hook sees the same state right after the move: no swap happened in between
        Snapshot memory s = hook.snapshot(id);
        Mandate memory m = hook.getMandate(id);
        int24 lo = _min(_min(s.tick, s.ema), s.navTick) - m.activeMarginTicks;
        int24 hi = _max(_max(s.tick, s.ema), s.navTick) + m.activeMarginTicks;
        bool contained = p.tickLower <= lo && p.tickUpper > hi;
        bool price = s.oracleFresh && s.tick >= s.bandLo && s.tick < s.bandHi
            && PolicyLib.absDiff(s.tick, s.prevClose) <= m.maxIntraBlockBps
            && PolicyLib.absDiff(s.prevClose, s.ema) <= uint256(m.maxExecDeviationBps) + 1;
        if (!contained || !price) i4Violated = true;
    }

    function _checkI5() internal {
        (uint128 b, uint128 a) = vault.positions();
        uint256 bv = hook.positionValue(id, b, vault.baseL(), vault.baseU());
        uint256 av = hook.positionValue(id, a, vault.activeL(), vault.activeU());
        if (av * 12 > bv) i5Violated = true;
    }

    function _checkOwnerBalance() internal {
        if (t0.balanceOf(owner) != ownerExpected0 || t1.balanceOf(owner) != ownerExpected1) i1Violated = true;
    }

    function _checkAllocatorEmpty() internal {
        if (t0.balanceOf(allocator) != 0 || t1.balanceOf(allocator) != 0) i1Violated = true;
    }

    function _doSwap(bool zeroForOne, uint256 amt) internal {
        vm.prank(trader);
        try swapper.swap(key, zeroForOne, amt, 0) {}
        catch (bytes memory r) {
            if (_isHookSwapRevert(r)) i3Violated = true;
        }
    }

    function _isHookSwapRevert(bytes memory r) internal view returns (bool) {
        if (r.length < 4 || bytes4(r) != CustomRevert.WrappedError.selector) return false;
        bytes memory tail = new bytes(r.length - 4);
        for (uint256 i; i < tail.length; ++i) {
            tail[i] = r[i + 4];
        }
        (address target, bytes4 sel,,) = abi.decode(tail, (address, bytes4, bytes, bytes));
        return target == address(hook) && sel == IHooks.beforeSwap.selector;
    }

    function _c(Currency_ c) internal pure returns (address) {
        return Currency_.unwrap(c);
    }

    function _min(int24 a, int24 b) internal pure returns (int24) {
        return a < b ? a : b;
    }

    function _max(int24 a, int24 b) internal pure returns (int24) {
        return a > b ? a : b;
    }
}

import {Currency as Currency_} from "@uniswap/v4-core/src/types/Currency.sol";

contract InvariantsTest is LocalInfra {
    Handler handler;
    RogueLP rogue;
    RogueLP outsider;

    function setUp() public override {
        super.setUp();
        rogue = new RogueLP(pm);
        _fund(address(rogue), 1_000_000e18, 1_000_000e18);
        vm.prank(curator);
        enforceHook.setVaultApproval(eId, address(rogue), true);
        enforceHook.queueImplementation(address(rogue).codehash);
        vm.warp(block.timestamp + 7 days + 1);
        vm.roll(block.number + 1);
        oracle.update();
        vm.mockCall(address(factory), abi.encodeCall(IPoolFactory.isVault, (address(rogue))), abi.encode(true));
        outsider = new RogueLP(pm);
        _fund(address(outsider), 1_000_000e18, 1_000_000e18);

        handler = new Handler(
            pm,
            enforceHook,
            eVault,
            oracle,
            swapper,
            rogue,
            outsider,
            _openPool(),
            [lpOwner, allocator, curator, trader, stranger, address(factory)],
            USDE
        );
        targetContract(address(handler));
    }

    function invariant_I1_OnlyOwnerMovesInventoryOut() public view {
        assertFalse(handler.i1Violated());
    }

    function invariant_I2_OwnerWithdrawAlwaysSucceeds() public view {
        assertFalse(handler.i2Violated());
    }

    function invariant_I3_BeforeSwapNeverReverts() public view {
        assertFalse(handler.i3Violated());
    }

    function invariant_I4_AcceptedAddsContainAndPassPriceChecks() public view {
        assertFalse(handler.i4Violated());
    }

    function invariant_I5_ActiveBelowBaseOverR() public view {
        assertFalse(handler.i5Violated());
    }

    function invariant_I6_OwnerExitNeverAuthorisesAdd() public view {
        assertFalse(handler.i6Violated());
    }

    function invariant_I7_OutsideLpsNeverTouchTheMandate() public view {
        assertFalse(handler.i7Violated());
    }

    function afterInvariant() public {
        emit log_named_uint("active accepted", handler.activeAccepted());
        emit log_named_uint("active rejected", handler.activeRejected());
        emit log_named_uint("withdrawals", handler.withdrawals());
    }
}

/// @notice The same invariants on an open pool, where outside LPs add and remove their own liquidity next to the vault.
contract InvariantsOpenTest is InvariantsTest {
    function _openPool() internal pure override returns (bool) {
        return true;
    }
}
