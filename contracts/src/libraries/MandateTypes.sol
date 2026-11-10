// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @notice Curator's rules for one pool. The ENFORCE pool and its SHADOW twin share the same mandate.
/// @dev bps thresholds are applied as tick deltas (1 tick = 1.0001x, so 1 tick ~= 1 bp). See docs/lp-interface.md.
struct Mandate {
    uint16 maxDiscountBps; // band side where the yield token trades below NAV
    uint16 premiumTolBps; // band side where the yield token trades above NAV
    uint16 maxExecDeviationBps; // |prevCloseEff - ema|
    uint16 maxIntraBlockBps; // |tick - prevCloseEff|
    int24 minActiveWidth; // ticks
    int24 maxActiveWidth; // ticks, <= bandWidth + 2 * baseDriftTicks
    int24 activeMarginTicks; // containment margin around min/max(tick, ema, nav)
    uint32 activeCooldown; // seconds between active range changes
    uint16 maxActiveRatio; // r: active value <= base value / r
    int24 baseDriftTicks; // base must cover band +- drift
    uint16 maxPublicRebaseNavBps; // anyone may rebase only when |tick - navTick| <= this
    uint32 maxOracleAge; // seconds
    uint32 emaTauSec; // EMA time constant, seconds
    uint32 maxMovePerSecQ; // Q32.32 ticks per second: EMA input clamp
    uint128 maxLpValue; // per-vault cap in token1 units, valued at EMA price
}

/// @notice A rebalance proposal from an allocator.
struct Plan {
    int24 tickLower;
    int24 tickUpper;
    uint128 liquidity;
    int24 expectedTick;
    uint16 maxTickSlippage;
    uint64 deadline;
}

/// @notice Encoded as abi.encode(uint8(action)) in hookData.
enum Action {
    REBALANCE,
    OWNER_EXIT,
    REBASE
}

/// @notice Reason codes for HookRejected / HookVerdict / PolicyViolationRejected.
enum Reason {
    ORACLE_STALE,
    OUT_OF_BAND,
    EXEC_DEVIATION,
    INTRA_BLOCK,
    NOT_CONTAINED,
    WIDTH,
    COOLDOWN,
    RATIO,
    CAP,
    RANGE_STACKED,
    BASE_COVERAGE,
    BAD_ACTION
}

/// @notice Pool-local price memory, one packed slot per pool.
struct PriceMemory {
    int64 emaQ; // Q32.32 tick
    int24 prevCloseTick; // tick at the first touch of the current block (= close of the previous block)
    uint32 lastTs;
    uint64 lastBlock;
}

/// @notice Values the hook used for a verdict. Emitted and returned to the vault.
struct Snapshot {
    int24 tick;
    int24 prevClose;
    int24 ema;
    int24 navTick;
    int24 bandLo;
    int24 bandHi;
    bool oracleFresh;
}

/// @notice Salts of the two positions each vault holds in PoolManager.
library Salts {
    bytes32 internal constant BASE = bytes32(uint256(0));
    bytes32 internal constant ACTIVE = bytes32(uint256(1));
}
