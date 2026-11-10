// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {PriceMemory} from "./MandateTypes.sol";

/// @notice Pool-local price memory: a time-weighted EMA of block-close ticks in Q32.32.
/// @dev All math is int256 and checked. `dt` is clamped to MAX_DT, so huge gaps can't overflow.
///      The input tick is first clamped to ema +- maxMovePerSec*dt (drag limit) and then, when the oracle
///      band is available, to [bandLo, bandHi] (NAV anchor).
library LocalEma {
    uint256 internal constant MAX_DT = 1 days;
    int256 internal constant Q = 1 << 32;

    struct Params {
        uint32 tauSec;
        uint32 maxMovePerSecQ;
        bool anchored;
        int24 bandLo;
        int24 bandHi;
    }

    /// @notice EMA after observing `tick` at time `nowTs`. Pure: the caller decides whether to write.
    function step(PriceMemory memory mem, int24 tick, uint256 nowTs, Params memory p)
        internal
        pure
        returns (int64 emaQ)
    {
        uint256 dt = nowTs > mem.lastTs ? nowTs - mem.lastTs : 0;
        if (dt == 0) return mem.emaQ;
        if (dt > MAX_DT) dt = MAX_DT;

        int256 ema = int256(mem.emaQ);
        int256 x = int256(tick) * Q;

        int256 maxMove = int256(uint256(p.maxMovePerSecQ)) * int256(dt);
        x = _clamp(x, ema - maxMove, ema + maxMove);
        if (p.anchored && p.bandLo <= p.bandHi) {
            x = _clamp(x, int256(p.bandLo) * Q, int256(p.bandHi) * Q);
        }

        int256 next = ema + ((x - ema) * int256(dt)) / (int256(dt) + int256(uint256(p.tauSec)));
        emaQ = int64(next); // |next| <= max(|ema|, |x|) <= 887272 * 2^32 < 2^63
    }

    /// @notice Floor of the Q32.32 EMA as a tick.
    function floorTick(int64 emaQ) internal pure returns (int24) {
        return int24(int256(emaQ) >> 32); // arithmetic shift = floor
    }

    /// @notice Ceil of the Q32.32 EMA as a tick.
    function ceilTick(int64 emaQ) internal pure returns (int24) {
        int256 f = int256(emaQ) >> 32;
        return int24((f << 32) == int256(emaQ) ? f : f + 1);
    }

    function _clamp(int256 v, int256 lo, int256 hi) private pure returns (int256) {
        if (v < lo) return lo;
        if (v > hi) return hi;
        return v;
    }
}
