// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test, Vm} from "forge-std/Test.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC4626} from "@openzeppelin/contracts/interfaces/IERC4626.sol";
import {V4PoolManagerDeployer} from "hookmate/artifacts/V4PoolManager.sol";

import {SubstrateMandateHook} from "../../src/SubstrateMandateHook.sol";
import {MandateVault} from "../../src/MandateVault.sol";
import {PoolFactory} from "../../src/PoolFactory.sol";
import {NavOracle} from "../../src/NavOracle.sol";
import {IMandateHook} from "../../src/interfaces/IMandateHook.sol";
import {IMandateVault} from "../../src/interfaces/IMandateVault.sol";
import {INavOracle} from "../../src/interfaces/INavOracle.sol";
import {Mandate, Plan, Snapshot, Reason, Salts} from "../../src/libraries/MandateTypes.sol";
import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";
import {PolicyLib} from "../../src/libraries/PolicyLib.sol";
import {SwapHelper} from "../../src/test-only/SwapHelper.sol";
import {MockUSDe} from "../../src/mocks/MockUSDe.sol";
import {MockSUSDe4626} from "../../src/mocks/MockSUSDe4626.sol";

/// @notice Full system: factory, ENFORCE + SHADOW hooks, oracle, one vault per pool for the same owner/allocator,
///         an initial base in each pool, a trader with a SwapHelper.
/// @dev Infra is virtual: LocalInfra (chain 31337, hookmate's pre-built canonical PoolManager, mock tokens at the
///      mainnet addresses) or ForkInfra (mainnet fork, canonical PoolManager, real USDe/sUSDe).
abstract contract MandateFixture is Test {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    address internal constant USDE = 0x4c9EDD5852cd905f086C759E8383e09bff1E68B3;
    address internal constant SUSDE = 0x9D39A5DE30e57443BfF2A8307A4256c8797A3497;
    uint160 internal constant HOOK_FLAGS = uint160(
        Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_SWAP_FLAG | Hooks.BEFORE_ADD_LIQUIDITY_FLAG
            | Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG
    );
    uint256 internal constant ORACLE_CAP_PER_DAY = 1e15; // 0.1% / day

    IPoolManager internal pm;
    PoolFactory internal factory;
    SubstrateMandateHook internal enforceHook;
    SubstrateMandateHook internal shadowHook;
    MandateVault internal vaultImpl;
    NavOracle internal oracle;
    SwapHelper internal swapper;
    IERC20 internal usde;
    IERC20 internal susde;

    PoolKey internal eKey;
    PoolKey internal sKey;
    PoolId internal eId;
    PoolId internal sId;
    MandateVault internal eVault;
    MandateVault internal sVault;

    address internal curator = makeAddr("curator");
    address internal lpOwner = makeAddr("owner");
    address internal allocator = makeAddr("allocator");
    address internal trader = makeAddr("trader");
    address internal stranger = makeAddr("stranger");

    uint256 internal constant DEPOSIT0 = 1_000_000e18; // USDe
    uint256 internal constant DEPOSIT1 = 800_000e18; // sUSDe

    // ------------------------------------------------------------ infra hooks

    function _deployInfra() internal virtual;
    function _fund(address to, uint256 a0, uint256 a1) internal virtual;

    /// @dev Raise the ERC-4626 rate by `bps` (yield accrual or donation).
    function _accrue(uint256 bps) internal virtual;

    // ------------------------------------------------------------ setup

    function demoMandate() internal pure returns (Mandate memory m) {
        m = Mandate({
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
            maxMovePerSecQ: uint32(1 << 31), // 0.5 tick / s
            maxLpValue: type(uint128).max
        });
    }

    /// @dev An open pool lets LPs that are not factory vaults add and remove their own liquidity; vaults stay under
    ///      the mandate. Suites that test open pools override this.
    function _openPool() internal view virtual returns (bool) {
        return false;
    }

    /// @dev Multiplies the vaults' deposits and the trader's funds. Studies override it to measure a bigger vault
    ///      directly instead of scaling a small one.
    function _scale() internal view virtual returns (uint256) {
        return 1;
    }

    function setUp() public virtual {
        _deployInfra();
        _deploySystem(demoMandate());
        _bootstrap();
    }

    function _deploySystem(Mandate memory m) internal {
        _deploySystemAt(m, 0xE0, 0x5A);
    }

    function _deploySystemAt(Mandate memory m, uint8 prefixE, uint8 prefixS) internal {
        factory = new PoolFactory(pm, address(this));
        enforceHook = _deployHook(IMandateHook.Mode.ENFORCE, prefixE);
        shadowHook = _deployHook(IMandateHook.Mode.SHADOW, prefixS);
        vaultImpl = new MandateVault(pm, address(factory));
        factory.wire(IMandateHook(address(enforceHook)), IMandateHook(address(shadowHook)), address(vaultImpl));
        oracle = new NavOracle(IERC4626(address(susde)), ORACLE_CAP_PER_DAY);
        swapper = new SwapHelper(pm);

        factory.setCurator(curator, true);
        factory.setToken(address(usde), true);
        factory.setToken(address(susde), true);

        vm.prank(curator);
        (eKey, sKey) = _openPool()
            ? factory.createOpenMandatePool(address(usde), address(susde), m, INavOracle(address(oracle)))
            : factory.createMandatePool(address(usde), address(susde), m, INavOracle(address(oracle)));
        eId = eKey.toId();
        sId = sKey.toId();

        bytes32 ch = cloneCodehash(address(vaultImpl));
        enforceHook.queueImplementation(ch);
        shadowHook.queueImplementation(ch);
        _passTime(7 days + 1);
        oracle.update();
    }

    function _deployHook(IMandateHook.Mode mode, uint8 prefix) internal returns (SubstrateMandateHook h) {
        address target = address(HOOK_FLAGS | (uint160(prefix) << 152) | (uint160(0xC0FFEE) << 100));
        deployCodeTo(
            "SubstrateMandateHook.sol:SubstrateMandateHook",
            abi.encode(address(pm), address(factory), uint8(mode), address(this), bytes32(0)),
            target
        );
        h = SubstrateMandateHook(target);
    }

    function _bootstrap() internal {
        eVault = _newVault(eKey, lpOwner, allocator);
        sVault = _newVault(sKey, lpOwner, allocator);
        uint256 k = _scale();
        _fund(lpOwner, 2 * DEPOSIT0 * k, 2 * DEPOSIT1 * k);
        _deposit(eVault, lpOwner, DEPOSIT0 * k, DEPOSIT1 * k);
        _deposit(sVault, lpOwner, DEPOSIT0 * k, DEPOSIT1 * k);
        vm.prank(lpOwner);
        eVault.rebaseBase();
        vm.prank(lpOwner);
        sVault.rebaseBase();
        _fund(trader, 10_000_000e18 * k, 10_000_000e18 * k);
        vm.startPrank(trader);
        usde.approve(address(swapper), type(uint256).max);
        susde.approve(address(swapper), type(uint256).max);
        vm.stopPrank();
    }

    function _newVault(PoolKey memory key, address owner_, address alloc) internal returns (MandateVault v) {
        vm.prank(owner_);
        v = MandateVault(factory.createVault(key, alloc));
        SubstrateMandateHook h = SubstrateMandateHook(address(key.hooks));
        vm.prank(curator);
        h.setVaultApproval(key.toId(), address(v), true);
    }

    function _deposit(MandateVault v, address owner_, uint256 a0, uint256 a1) internal {
        vm.startPrank(owner_);
        IERC20(Currency.unwrap(v.poolKey().currency0)).approve(address(v), a0);
        IERC20(Currency.unwrap(v.poolKey().currency1)).approve(address(v), a1);
        v.deposit(a0, a1);
        vm.stopPrank();
    }

    // ------------------------------------------------------------ helpers

    /// @notice EIP-1167 runtime code hash of a clone of `impl` (what the hook's implementation allowlist keys on).
    function cloneCodehash(address impl) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(hex"363d3d373d3d3d363d73", impl, hex"5af43d82803e903d91602b57fd5bf3"));
    }

    function _passTime(uint256 secs) internal {
        vm.roll(block.number + (secs / 12 > 0 ? secs / 12 : 1));
        vm.warp(block.timestamp + secs);
    }

    /// @notice New block, `secs` later (default mainnet cadence 12 s).
    function _nextBlock() internal {
        vm.roll(block.number + 1);
        vm.warp(block.timestamp + 12);
    }

    function _tick(PoolId id) internal view returns (int24 t) {
        (, t,,) = pm.getSlot0(id);
    }

    function _pushTo(PoolKey memory key, int24 target) internal {
        vm.prank(trader);
        swapper.swapToTick(key, target, 10_000_000e18 * _scale());
    }

    function _swapExactIn(PoolKey memory key, bool zeroForOne, uint256 amt) internal {
        vm.prank(trader);
        swapper.swap(key, zeroForOne, amt, 0);
    }

    /// @notice A plan whose range contains tick, EMA and NAV +- margin with the given width.
    function _containingPlan(MandateVault v, int24 width) internal view returns (Plan memory p) {
        PoolId id = v.poolId();
        IMandateHook h = v.hook();
        Snapshot memory s = h.snapshot(id);
        Mandate memory m = h.getMandate(id);
        int24 lo = _min(_min(s.tick, s.ema), s.navTick) - m.activeMarginTicks;
        int24 hi = _max(_max(s.tick, s.ema + 1), s.navTick) + m.activeMarginTicks;
        int24 need = hi - lo + 1;
        if (width < need) width = need;
        int24 pad = (width - need) / 2;
        p.tickLower = lo - pad;
        p.tickUpper = p.tickLower + width;
        p.expectedTick = s.tick;
        p.maxTickSlippage = 50;
        p.deadline = uint64(block.timestamp + 1 hours);
        p.liquidity = _maxActiveLiq(v, p.tickLower, p.tickUpper);
    }

    /// @notice 95% of the largest active liquidity the ratio allows against the current base.
    function _maxActiveLiq(MandateVault v, int24 l, int24 u) internal view returns (uint128) {
        PoolId id = v.poolId();
        IMandateHook h = v.hook();
        (uint128 bLiq,) = v.positions();
        uint256 baseVal = h.positionValue(id, bLiq, v.baseL(), v.baseU());
        uint256 unitVal = h.positionValue(id, 1e18, l, u);
        Mandate memory m = h.getMandate(id);
        return uint128(baseVal * 1e18 / unitVal / m.maxActiveRatio * 95 / 100);
    }

    /// @dev When `_expectRejected` was called first, asserts the vault emitted PolicyViolationRejected with EXACTLY
    ///      that reason and that the active position didn't change.
    function _setActive(MandateVault v, Plan memory p) internal {
        if (_pendingReason == 0) {
            vm.prank(v.allocator());
            v.setActive(p);
            return;
        }
        uint8 want = _pendingReason - 1;
        _pendingReason = 0;
        (, uint128 a0) = v.positions();
        vm.recordLogs();
        vm.prank(v.allocator());
        v.setActive(p);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool found;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(v) && logs[i].topics[0] == IMandateVault.PolicyViolationRejected.selector) {
                (uint8 reason,,,,,,, uint8 action) =
                    abi.decode(logs[i].data, (uint8, int24, int24, int24, int24, int24, int24, uint8));
                assertEq(action, 0, "setActive rejections are tagged REBALANCE");
                assertEq(reason, want, "rejection reason");
                found = true;
            }
        }
        assertTrue(found, "expected PolicyViolationRejected");
        (, uint128 a1) = v.positions();
        assertEq(a1, a0, "rejected move left the active position unchanged");
    }

    /// @notice Vault value in token1 at NAV: idle + both positions.
    function _vaultValueAtNav(MandateVault v) internal view returns (uint256) {
        (uint256 t0, uint256 t1) = _vaultTokens(v);
        (,, int24 navTick,) = v.hook().bandOf(v.poolId());
        return t1 + PolicyLib.toToken1(TickMath.getSqrtPriceAtTick(navTick), t0);
    }

    /// @notice Tokens a vault controls, **including the fees its positions earned and haven't collected yet**.
    ///         Studies compare a protected vault with its twin: an executed move pokes the positions and collects
    ///         their fees, a refused one doesn't, so without the owed fees the side that moved looks richer by the
    ///         fees it happened to collect. With them, a vault that is its pool's only LP changes by exactly minus
    ///         what the traders made (Seeds.t.sol checks this to a cent).
    function _vaultTokensWithFees(MandateVault v) internal view returns (uint256 t0, uint256 t1) {
        (t0, t1) = _vaultTokens(v);
        (uint256 b0, uint256 b1) = _owedFees(v, v.baseL(), v.baseU(), Salts.BASE);
        (uint256 a0, uint256 a1) = _owedFees(v, v.activeL(), v.activeU(), Salts.ACTIVE);
        t0 += b0 + a0;
        t1 += b1 + a1;
    }

    function _owedFees(MandateVault v, int24 l, int24 u, bytes32 salt) internal view returns (uint256 f0, uint256 f1) {
        (uint128 liq, uint256 last0, uint256 last1) = pm.getPositionInfo(v.poolId(), address(v), l, u, salt);
        if (liq == 0) return (0, 0);
        (uint256 g0, uint256 g1) = pm.getFeeGrowthInside(v.poolId(), l, u);
        unchecked {
            f0 = FullMath.mulDiv(g0 - last0, liq, 1 << 128);
            f1 = FullMath.mulDiv(g1 - last1, liq, 1 << 128);
        }
    }

    /// @notice Total tokens a vault controls right now (idle + positions at the current price).
    function _vaultTokens(MandateVault v) internal view returns (uint256 t0, uint256 t1) {
        (uint160 sqrtP,,,) = pm.getSlot0(v.poolId());
        (uint128 bLiq, uint128 aLiq) = v.positions();
        (uint256 b0, uint256 b1) = PolicyLib.amounts(sqrtP, bLiq, v.baseL(), v.baseU());
        t0 = IERC20(Currency.unwrap(v.poolKey().currency0)).balanceOf(address(v)) + b0;
        t1 = IERC20(Currency.unwrap(v.poolKey().currency1)).balanceOf(address(v)) + b1;
        (b0, b1) = PolicyLib.amounts(sqrtP, aLiq, v.activeL(), v.activeU());
        t0 += b0;
        t1 += b1;
    }

    uint8 internal _pendingReason; // reason + 1, 0 = none

    /// @notice The next `_setActive` must be soft-rejected with exactly `r`.
    function _expectRejected(MandateVault v, Reason r) internal {
        v;
        _pendingReason = uint8(r) + 1;
    }

    function _min(int24 a, int24 b) internal pure returns (int24) {
        return a < b ? a : b;
    }

    function _max(int24 a, int24 b) internal pure returns (int24) {
        return a > b ? a : b;
    }
}

/// @notice Chain 31337: hookmate's pre-built canonical PoolManager bytecode + mock tokens at the mainnet addresses.
abstract contract LocalInfra is MandateFixture {
    function _deployInfra() internal virtual override {
        pm = IPoolManager(V4PoolManagerDeployer.deploy(address(0x4444)));
        deployCodeTo("MockUSDe.sol:MockUSDe", USDE);
        deployCodeTo("MockSUSDe4626.sol:MockSUSDe4626", abi.encode(USDE), SUSDE);
        usde = IERC20(USDE);
        susde = IERC20(SUSDE);
        // NAV ~ 1.2575: 1M shares backed by 1.2575M USDe
        MockUSDe(USDE).mint(address(this), 1_257_500e18);
        usde.approve(SUSDE, type(uint256).max);
        MockSUSDe4626(SUSDE).deposit(1_000_000e18, address(this));
        usde.transfer(SUSDE, 257_500e18);
    }

    function _fund(address to, uint256 a0, uint256 a1) internal virtual override {
        MockUSDe(USDE).mint(to, a0);
        // keep NAV unchanged: back the new shares with assets at the current rate
        uint256 backing = IERC4626(SUSDE).convertToAssets(a1);
        MockSUSDe4626(SUSDE).faucet(to, a1);
        MockUSDe(USDE).mint(SUSDE, backing);
    }

    function _accrue(uint256 bps) internal virtual override {
        uint256 assets = IERC4626(SUSDE).totalAssets();
        MockUSDe(USDE).mint(SUSDE, assets * bps / 10_000);
    }
}

/// @notice Mainnet fork (chain id 1): canonical PoolManager, real USDe and sUSDe.
abstract contract ForkInfra is MandateFixture {
    address internal constant POOL_MANAGER = 0x000000000004444c5dc75cB358380D2e3dE08A90;

    function _deployInfra() internal virtual override {
        vm.createSelectFork(
            vm.envOr("MAINNET_RPC_URL", string("https://eth.drpc.org")), vm.envOr("FORK_BLOCK", uint256(26_385_000))
        );
        require(block.chainid == 1 && POOL_MANAGER.code.length > 0, "not a mainnet fork");
        pm = IPoolManager(POOL_MANAGER);
        usde = IERC20(USDE);
        susde = IERC20(SUSDE);
    }

    function _fund(address to, uint256 a0, uint256 a1) internal virtual override {
        deal(USDE, to, usde.balanceOf(to) + a0);
        deal(SUSDE, to, susde.balanceOf(to) + a1);
    }

    function _accrue(uint256 bps) internal virtual override {
        uint256 assets = IERC4626(SUSDE).totalAssets();
        deal(USDE, SUSDE, usde.balanceOf(SUSDE) + assets * bps / 10_000);
    }
}

/// @notice The same mainnet fork with a second ERC-4626: DAI and sDAI (Sky savings rate). Nothing in the hook, the
///         vault or the oracle is specific to sUSDe; DAI < sDAI by address, so the orientation matches USDe/sUSDe.
abstract contract SdaiForkInfra is ForkInfra {
    address internal constant DAI = 0x6B175474E89094C44Da98b954EedeAC495271d0F;
    address internal constant SDAI = 0x83F20F44975D03b1b09e64809B757c47f942BEeA;

    function _deployInfra() internal virtual override {
        super._deployInfra();
        usde = IERC20(DAI); // the fixture's "asset" and "yield token" slots
        susde = IERC20(SDAI);
    }

    function _fund(address to, uint256 a0, uint256 a1) internal virtual override {
        deal(DAI, to, usde.balanceOf(to) + a0);
        deal(SDAI, to, susde.balanceOf(to) + a1);
    }

    function _accrue(uint256) internal virtual override {
        revert("sDAI accrues with time (the savings rate), not by donation");
    }
}

