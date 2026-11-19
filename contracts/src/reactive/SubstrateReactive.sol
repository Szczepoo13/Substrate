// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {AbstractReactive} from "reactive-omni/base/AbstractReactive.sol";
import {ISystemContract} from "reactive-omni/interfaces/ISystemContract.sol";
import {MandateLib} from "../libraries/MandateLib.sol";

/// @title SubstrateReactive (Reactive Network)
/// @notice Two flows:
///   1. NavPosted(rate, ts) on the origin beacon  -> ReactiveNavOracle.receiveRate on the pool chain.
///   2. PoolManager Swap of the pool with |tick - navTick| <= maxPublicRebaseNavBps -> RebaseTrigger.trigger(vault),
///      debounced to at most once per `debounceBlocks` (origin-chain blocks of the Swap) per vault.
///   BaseRebased from a vault resets that vault's debounce window.
/// @dev reactive-lib-omni: subscriptions live in the system contract (0x8888…8888), which also calls react() and
///      takes the callback requests; the callback proxy injects this contract's address as the first argument, and
///      the receivers accept only that address. The contract keeps the last NAV it relayed, so it can turn a Swap
///      tick into a distance from NAV without reading the destination chain. The RebaseTrigger re-checks everything.
contract SubstrateReactive is AbstractReactive {
    uint64 public constant CALLBACK_GAS = 1_000_000;

    // keccak256("NavPosted(uint256,uint64)")
    uint256 public constant NAV_POSTED_TOPIC = uint256(keccak256("NavPosted(uint256,uint64)"));
    // keccak256("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)")
    uint256 public constant SWAP_TOPIC =
        uint256(keccak256("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)"));
    // keccak256("BaseRebased(int24,int24,uint128,address)")
    uint256 public constant BASE_REBASED_TOPIC = uint256(keccak256("BaseRebased(int24,int24,uint128,address)"));

    uint256 public immutable originChainId;
    uint256 public immutable destChainId;
    address public immutable beacon;
    address public immutable poolManager;
    bytes32 public immutable poolId;
    address public immutable navReceiver;
    address public immutable trigger;
    uint16 public immutable maxPublicRebaseNavBps;
    bool public immutable yieldIsCurrency1;
    uint256 public immutable debounceBlocks;

    address[] public vaults;
    mapping(address => bool) public isWatched;
    mapping(address => uint256) public lastTriggerBlock;
    /// @notice The NAV as the destination oracle holds it: the same growth cap and monotonic timestamps as
    ///         ReactiveNavOracle, so nearNav() measures against the band the hook actually uses.
    uint256 public lastRate;
    uint64 public lastRateTs;
    uint256 public immutable capPerDay;

    struct Config {
        uint256 originChainId;
        uint256 destChainId;
        address beacon;
        address poolManager;
        bytes32 poolId;
        address navReceiver;
        address trigger;
        uint16 maxPublicRebaseNavBps;
        bool yieldIsCurrency1;
        uint256 debounceBlocks;
        uint256 initialRate;
        uint64 initialRateTs;
        uint256 capPerDay;
    }

    constructor(Config memory c, address[] memory _vaults) payable {
        originChainId = c.originChainId;
        destChainId = c.destChainId;
        beacon = c.beacon;
        poolManager = c.poolManager;
        poolId = c.poolId;
        navReceiver = c.navReceiver;
        trigger = c.trigger;
        maxPublicRebaseNavBps = c.maxPublicRebaseNavBps;
        yieldIsCurrency1 = c.yieldIsCurrency1;
        debounceBlocks = c.debounceBlocks;
        lastRate = c.initialRate;
        lastRateTs = c.initialRateTs;
        capPerDay = c.capPerDay;
        for (uint256 i; i < _vaults.length; ++i) {
            vaults.push(_vaults[i]);
            isWatched[_vaults[i]] = true;
        }

        SYSTEM.subscribe(originChainId, beacon, NAV_POSTED_TOPIC, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
        SYSTEM.subscribe(destChainId, poolManager, SWAP_TOPIC, uint256(poolId), REACTIVE_IGNORE, REACTIVE_IGNORE);
        for (uint256 i; i < _vaults.length; ++i) {
            SYSTEM.subscribe(
                destChainId, _vaults[i], BASE_REBASED_TOPIC, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE
            );
        }
    }

    /// @notice Settles an outstanding debt to the system contract from this contract's balance.
    function coverDebt() external {
        _coverDebt();
    }

    function vaultCount() external view returns (uint256) {
        return vaults.length;
    }

    function react(LogRecord calldata log) external onlySystem {
        if (log.topic0 == NAV_POSTED_TOPIC && log.contractAddress == beacon && log.chainId == originChainId) {
            (uint256 rate, uint64 ts) = abi.decode(log.data, (uint256, uint64));
            // a post the oracle would ignore (not newer, or out of range) is neither tracked nor relayed: NavBeacon.poke
            // is public, and every callback is paid for
            if (ts <= lastRateTs || rate < 1e9 || rate > 1e27) return;
            lastRate = cappedRate(rate, ts);
            lastRateTs = ts;
            _callback(navReceiver, abi.encodeWithSignature("receiveRate(address,uint256,uint64)", address(0), rate, ts));
        } else if (
            log.topic0 == SWAP_TOPIC && log.contractAddress == poolManager && log.chainId == destChainId
                && bytes32(log.topic1) == poolId
        ) {
            if (lastRate == 0) return;
            (,,,, int24 tick,) = abi.decode(log.data, (int128, int128, uint160, uint128, int24, uint24));
            if (!nearNav(tick, lastRate)) return;
            for (uint256 i; i < vaults.length; ++i) {
                address v = vaults[i];
                if (lastTriggerBlock[v] != 0 && log.blockNumber < lastTriggerBlock[v] + debounceBlocks) continue;
                lastTriggerBlock[v] = log.blockNumber;
                _callback(trigger, abi.encodeWithSignature("trigger(address,address)", address(0), v));
            }
        } else if (log.topic0 == BASE_REBASED_TOPIC && log.chainId == destChainId && isWatched[log.contractAddress]) {
            lastTriggerBlock[log.contractAddress] = log.blockNumber;
        }
    }

    /// @dev The first argument of `payload` is a placeholder the callback proxy replaces with this contract's address.
    function _callback(address recipient, bytes memory payload) internal {
        SYSTEM.requestCallbackV_1_0(
            ISystemContract.CallbackConfiguration_V_1_0({
                chainId: destChainId, recipient: recipient, gasLimit: CALLBACK_GAS, payload: payload
            })
        );
    }

    /// @notice What ReactiveNavOracle.receiveRate will store for (raw, ts): old/equal ts and out-of-range rates
    ///         keep the current rate; growth is capped by capPerDay * min(elapsed, 1 day); falls are accepted.
    function cappedRate(uint256 raw, uint64 ts) public view returns (uint256) {
        if (ts <= lastRateTs || raw < 1e9 || raw > 1e27) return lastRate;
        uint256 elapsed = ts - lastRateTs;
        if (elapsed > 1 days) elapsed = 1 days;
        uint256 maxRate = lastRate * (1e18 + capPerDay * elapsed / 1 days) / 1e18;
        return raw > maxRate ? maxRate : raw;
    }

    /// @notice Same distance rule as the vault's public rebase path.
    function nearNav(int24 tick, uint256 rate) public view returns (bool) {
        (int24 navTick,) = MandateLib.navTicks(rate, yieldIsCurrency1);
        int256 d = int256(tick) - int256(navTick);
        if (d < 0) d = -d;
        return uint256(d) <= maxPublicRebaseNavBps;
    }
}
