#!/usr/bin/env python3
"""Targeted mutation testing for the Substrate contracts.

Each mutant breaks ONE safety rule (a check removed, a comparison flipped, a guard bypassed).
A mutant is KILLED when `forge test` (unit + local headline + invariants, no fork) fails.
Survivors are listed in docs/MUTATION.md and need a new test or a justification.

Usage: python3 tools/mutation/mutate.py [--only LABEL_SUBSTRING]
"""
import os
import subprocess
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
C = os.environ.get("MUT_CONTRACTS", os.path.join(ROOT, "contracts"))
HOOK = "src/SubstrateMandateHook.sol"
VAULT = "src/MandateVault.sol"
EMA = "src/libraries/LocalEma.sol"
MLIB = "src/libraries/MandateLib.sol"
ORACLE = "src/NavOracle.sol"
FACTORY = "src/PoolFactory.sol"
RC = "src/reactive/SubstrateReactive.sol"
RNO = "src/reactive/ReactiveNavOracle.sol"
RT = "src/reactive/RebaseTrigger.sol"
FEED = "src/FeedNavOracle.sol"
RSF = "src/RedStoneAdapterFeed.sol"

# (label, file, original, mutant)
MUTANTS = [
    # ---- push-feed reference (RedStone / Chainlink) and the RedStone adapter shim
    ("feed: answer <= 0 accepted", FEED, "if (r.answer <= 0) return (2, r);", "if (false) return (2, r);"),
    ("feed: future round accepted", FEED, "if (r.updatedAt == 0 || r.updatedAt > block.timestamp) return (3, r);", "if (r.updatedAt == 0) return (3, r);"),
    ("feed: older round accepted", FEED, "if (why == 0 && r.feedTs < feedTs) why = 4;", "if (false) why = 4;"),
    ("feed: overflow unchecked", FEED, "if (a > type(uint256).max / 1e18) return (5, r);", "if (false) return (5, r);"),
    ("feed: range unchecked", FEED, "if (price < MIN_RATE || price > MAX_RATE) return (5, r);", "if (false) return (5, r);"),
    ("feed: base move dropped", FEED, "if (r.feedTs == feedTs && r.baseTs == baseTs) return;", "if (r.feedTs == feedTs) return;"),
    ("feed: fresh as the newer factor", FEED, "lastUpdate = r.feedTs < r.baseTs ? r.feedTs : r.baseTs;", "lastUpdate = r.feedTs > r.baseTs ? r.feedTs : r.baseTs;"),
    ("feed: no growth cap", FEED, "if (r.rate > maxRate) (r.rate, capped) = (maxRate, true);", "if (false) (r.rate, capped) = (maxRate, true);"),
    ("feed: base ignored", FEED, "price = b * price / 1e18;", "price = price;"),
    ("redstone shim: no value guard", RSF, '        require(value <= uint256(type(int256).max), "value");\n', "\n"),
    ("redstone shim: data time (ms) as round time", RSF, "(, uint256 blockTs, uint256 value) = adapter.getLastUpdateDetails(dataFeedId);", "(uint256 blockTs,, uint256 value) = adapter.getLastUpdateDetails(dataFeedId);"),
    # ---- hook: price checks
    ("hook: drop OUT_OF_BAND", HOOK, "if (s.tick < s.bandLo || s.tick >= s.bandHi) return (false, Reason.OUT_OF_BAND);", "if (false) return (false, Reason.OUT_OF_BAND);"),
    ("hook: drop ORACLE_STALE", HOOK, "if (!s.oracleFresh) return (false, Reason.ORACLE_STALE);", "if (false) return (false, Reason.ORACLE_STALE);"),
    ("hook: drop EXEC_DEVIATION", HOOK, "> uint256(m.maxExecDeviationBps) << 32) {", "> type(uint256).max) {"),
    ("hook: drop INTRA_BLOCK", HOOK, "if (PolicyLib.absDiff(s.tick, s.prevClose) > m.maxIntraBlockBps) return (false, Reason.INTRA_BLOCK);", "if (false) return (false, Reason.INTRA_BLOCK);"),
    ("hook: prevClose = tick always", HOOK, "            s.prevClose = mm.prevCloseTick;\n", "            s.prevClose = s.tick;\n"),
    # ---- hook: active rules
    ("hook: containment lower only", HOOK, "if (!(p.tickLower <= lo && p.tickUpper > hi)) return (false, Reason.NOT_CONTAINED);", "if (!(p.tickLower <= lo)) return (false, Reason.NOT_CONTAINED);"),
    ("hook: containment ignores NAV", HOOK, "int24 lo = _min3(c.s.tick, LocalEma.floorTick(c.emaQ), c.s.navTick) - m.activeMarginTicks;", "int24 lo = _min3(c.s.tick, LocalEma.floorTick(c.emaQ), c.s.tick) - m.activeMarginTicks;"),
    ("hook: drop WIDTH", HOOK, "if (width < m.minActiveWidth || width > m.maxActiveWidth) return (false, Reason.WIDTH);", "if (false) return (false, Reason.WIDTH);"),
    ("hook: drop RANGE_STACKED (active)", HOOK, "if (!sameRange && _liq(c.id, c.vault, vs.activeL, vs.activeU, Salts.ACTIVE) != 0) {", "if (false) {"),
    ("hook: drop COOLDOWN", HOOK, "if (!(c.action == Action.REBASE && sameRange) && block.timestamp < vs.lastActiveChange + m.activeCooldown) {", "if (false) {"),
    ("hook: cooldown exempts every REBASE", HOOK, "if (!(c.action == Action.REBASE && sameRange) && block.timestamp", "if (!(c.action == Action.REBASE) && block.timestamp"),
    ("hook: ratio without r", HOOK, "if (activeVal * m.maxActiveRatio > baseVal) return (false, Reason.RATIO);", "if (activeVal > baseVal) return (false, Reason.RATIO);"),
    ("hook: drop CAP", HOOK, "if (baseVal + activeVal > m.maxLpValue) return (false, Reason.CAP);", "if (false) return (false, Reason.CAP);"),
    ("hook: ratio on PRE-op liquidity", HOOK, "        if (p.salt == salt) liq += p.liquidityDelta;\n", "\n"),
    ("hook: base coverage dropped", HOOK, "if (p.tickLower > c.s.bandLo - m.baseDriftTicks || p.tickUpper < c.s.bandHi + m.baseDriftTicks) {", "if (false) {"),
    ("hook: base add without REBASE", HOOK, "        if (c.action != Action.REBASE) return (false, Reason.BAD_ACTION);\n        if (p.tickLower > c.s.bandLo", "        if (p.tickLower > c.s.bandLo"),
    # ---- hook: both-mode guards
    ("hook: add skips admission", HOOK, "        if (!_admitted(id, sender)) {\n            // an open pool", "        if (false) {\n            // an open pool"),
    ("hook: add skips BadSalt", HOOK, "        if (p.salt != Salts.BASE && p.salt != Salts.ACTIVE) revert BadSalt();\n        if (!validAction || action == Action.OWNER_EXIT) {", "        if (!validAction || action == Action.OWNER_EXIT) {"),
    ("hook: OWNER_EXIT allowed on add", HOOK, "if (!validAction || action == Action.OWNER_EXIT) {", "if (!validAction) {"),
    ("hook: owner exit is checked", HOOK, "if (validAction && action == Action.OWNER_EXIT) return this.beforeRemoveLiquidity.selector;", "if (false) return this.beforeRemoveLiquidity.selector;"),
    ("hook: ENFORCE never reverts", HOOK, "if (!ok && (mode == Mode.ENFORCE || reason == Reason.RANGE_STACKED)) {", "if (!ok && (mode == Mode.SHADOW || reason == Reason.RANGE_STACKED)) {"),
    # ---- open pools and the 24.11 fixes (R2, R3, R4, R9, R10)
    ("open pool: factory vaults pass as outsiders", HOOK, "return pools[id].open && !IPoolFactory(factory).isVault(v);", "return pools[id].open;"),
    ("open pool: closed pools let outsiders in", HOOK, "return pools[id].open && !IPoolFactory(factory).isVault(v);", "return !IPoolFactory(factory).isVault(v);"),
    ("open pool: outsider exit refused", HOOK, "            if (_outsider(id, sender)) return this.beforeRemoveLiquidity.selector;\n", "\n"),
    ("open pool: hash ignores openness", MLIB, "return keccak256(abi.encode(m, oracle, yieldIsCurrency1, open));", "return keccak256(abi.encode(m, oracle, yieldIsCurrency1));"),
    ("R2: band read uncapped", HOOK, "try this.bandOf{gas: BAND_READ_GAS}(id)", "try this.bandOf(id)"),
    ("R3: re-queue restarts the timelock", HOOK, "if (implActiveAt[codehash] != 0) revert AlreadyQueued();", "if (false) revert AlreadyQueued();"),
    ("R4: hash ignores the oracle", MLIB, "return keccak256(abi.encode(m, oracle, yieldIsCurrency1, open));", "return keccak256(abi.encode(m, yieldIsCurrency1, open));"),
    ("R9: twin records a stacked range that broke another rule first", HOOK, "if (!ok && mode == Mode.SHADOW && _stacked(c, p)) reason = Reason.RANGE_STACKED;", "if (false) reason = Reason.RANGE_STACKED;"),
    ("R9: twin records stacked ranges", HOOK, "if (!ok && (mode == Mode.ENFORCE || reason == Reason.RANGE_STACKED)) {", "if (!ok && mode == Mode.ENFORCE) {"),
    ("R10: migrate to another pool", VAULT, "PoolId.unwrap(k.toId()) != PoolId.unwrap(poolId) || nv.owner() != owner", "nv.owner() != owner"),
    ("hook: no implementation timelock", HOOK, "if (at == 0 || block.timestamp < at) return false;", "if (at == 0) return false;"),
    ("hook: no curator approval", HOOK, "        if (!approved[id][v]) return false;\n", "\n"),
    ("hook: memory written on every swap", HOOK, "if (mm.lastBlock != block.number) {\n            (, int24 tick,,) = poolManager.getSlot0(id);", "if (true) {\n            (, int24 tick,,) = poolManager.getSlot0(id);"),
    ("hook: active remove skips price checks", HOOK, "            (ok, reason) = _priceChecks(c.s, c.emaQ, pools[id].m);\n        } else {", "        } else {"),
    # ---- libs
    ("ema: no drag clamp", EMA, "x = _clamp(x, ema - maxMove, ema + maxMove);", "x = x;"),
    ("ema: no NAV anchor", EMA, "x = _clamp(x, int256(p.bandLo) * Q, int256(p.bandHi) * Q);", "x = x;"),
    ("ema: tau ignored", EMA, "/ (int256(dt) + int256(uint256(p.tauSec)));", "/ (int256(dt) + 1);"),
    ("mandatelib: band sides swapped", MLIB, "? (int24(uint24(premiumTolBps)), int24(uint24(maxDiscountBps)))", "? (int24(uint24(maxDiscountBps)), int24(uint24(premiumTolBps)))"),
    ("oracle: no growth cap", ORACLE, "bool capped = raw > maxRate;", "bool capped = false;"),
    ("oracle: cap per call, not elapsed", ORACLE, "uint256 maxRate = rate * (1e18 + capPerDay * elapsed / 1 days) / 1e18;", "uint256 maxRate = rate * (1e18 + capPerDay) / 1e18;"),
    # ---- vault
    ("vault: owner exit marked REBALANCE", VAULT, "bytes memory hd = abi.encode(uint256(Action.OWNER_EXIT));", "bytes memory hd = abi.encode(uint256(Action.REBALANCE));"),
    ("vault: unknown errors swallowed", VAULT, "        if (!x.ok) {\n            assembly", "        if (false) {\n            assembly"),
    ("vault: same allocator resets cooldown", VAULT, "        if (a == old) return;\n", "\n"),
    ("hook: cooldown reset not rate-limited", HOOK, "if (vs.lastCooldownReset != 0 && block.timestamp < vs.lastCooldownReset + pools[id].m.activeCooldown) {", "if (false) {"),
    ("vault: rebase rejection tagged REBALANCE", VAULT, "            _onReject(r, Action.REBASE);", "            _onReject(r, Action.REBALANCE);"),
    ("vault: decode ignores target", VAULT, "if (target != hook_ || inner.length < 4", "if (inner.length < 4"),
    ("vault: migrate ignores allocator", VAULT, "|| nv.allocator() != expectedAllocator", "|| false"),
    ("vault: migrate to non-vault", VAULT, "if (newVault == address(this) || !IPoolFactory(factory).isVault(newVault)) revert BadMigrationTarget();", "if (newVault == address(this)) revert BadMigrationTarget();"),
    ("vault: public rebase anywhere", VAULT, "if (PolicyLib.absDiff(tick, navTick) > m.maxPublicRebaseNavBps) revert NotAuthorized();", "if (false) revert NotAuthorized();"),
    ("vault: public rebase always", VAULT, "            if (!needsRebase()) revert NotAuthorized();\n", "\n"),
    ("vault: withdraw sends all idle", VAULT, "a0 = (b0 - i0) + i0 * bps / BPS;", "a0 = (b0 - i0) + i0;"),
    ("vault: no deadline", VAULT, "if (block.timestamp > plan.deadline) revert DeadlineExpired();", ""),
    ("vault: no slippage guard", VAULT, "if (PolicyLib.absDiff(tick, plan.expectedTick) > plan.maxTickSlippage) {", "if (false) {"),
    ("vault: setActive open to anyone", VAULT, "if (msg.sender != allocator) revert OnlyAllocator();", ""),
    ("vault: rebase active not ratio-capped", VAULT, "            l = l * baseVal / (aVal * r);\n", "\n"),
    ("vault: base takes all idle", VAULT, "(f.av0 > f.r0 ? f.av0 - f.r0 : 0) * r / (r + 1),", "(f.av0 > f.r0 ? f.av0 - f.r0 : 0),"),
    ("vault: no cooldown reset on rotation", VAULT, "try hook.resetCooldown(poolId) {}", "try this.poolKey() {}"),
    # ---- factory
    ("factory: vault not registered", FACTORY, "        isVault[vault] = true;\n", "\n"),
    ("factory: orientation flipped", FACTORY, "bool yieldIsCurrency1 = yieldToken > assetToken;", "bool yieldIsCurrency1 = yieldToken < assetToken;"),
    # ---- reactive (reactive-lib-omni)
    ("reactive: react() open to anyone", RC, "function react(LogRecord calldata log) external onlySystem {", "function react(LogRecord calldata log) external {"),
    ("reactive: NavPosted from any contract", RC, "log.topic0 == NAV_POSTED_TOPIC && log.contractAddress == beacon && log.chainId == originChainId", "log.topic0 == NAV_POSTED_TOPIC && log.chainId == originChainId"),
    ("reactive: swaps of any pool", RC, "\n                && bytes32(log.topic1) == poolId\n", "\n"),
    ("reactive: subscribes to every pool", RC, "SYSTEM.subscribe(destChainId, poolManager, SWAP_TOPIC, uint256(poolId), REACTIVE_IGNORE, REACTIVE_IGNORE);", "SYSTEM.subscribe(destChainId, poolManager, SWAP_TOPIC, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);"),
    ("reactive: no near-NAV filter", RC, "            if (!nearNav(tick, lastRate)) return;\n", "\n"),
    ("reactive: no debounce", RC, "                if (lastTriggerBlock[v] != 0 && log.blockNumber < lastTriggerBlock[v] + debounceBlocks) continue;\n", "\n"),
    ("reactive: tracks the raw rate", RC, "lastRate = cappedRate(rate, ts);", "lastRate = rate;"),
    ("reactive: callback to the origin chain", RC, "chainId: destChainId, recipient: recipient", "chainId: originChainId, recipient: recipient"),
    ("reactive oracle: any caller, not the proxy", RNO, "        external\n        onlyServiceProvider\n        onlyCallbackSender(sender)\n", "        external\n        onlyCallbackSender(sender)\n"),
    ("reactive oracle: any reactive contract", RNO, "        external\n        onlyServiceProvider\n        onlyCallbackSender(sender)\n", "        external\n        onlyServiceProvider\n"),
    ("reactive oracle: no growth cap", RNO, "bool capped = raw > maxRate;", "bool capped = false;"),
    ("reactive oracle: old checkpoints accepted", RNO, "if (ts <= lastUpdate || raw < 1e9 || raw > 1e27) {", "if (raw < 1e9 || raw > 1e27) {"),
    ("reactive oracle: trusts a future clock", RNO, "        if (ts > block.timestamp) ts = uint64(block.timestamp); // never trust a future clock\n", "\n"),
    ("reactive trigger: any caller, not the proxy", RT, "external onlyServiceProvider onlyCallbackSender(sender) {", "external onlyCallbackSender(sender) {"),
    ("reactive trigger: any reactive contract", RT, "external onlyServiceProvider onlyCallbackSender(sender) {", "external onlyServiceProvider {"),
    ("reactive trigger: non-vaults accepted", RT, "if (!factory.isVault(vault)) {", "if (false) {"),
    ("reactive: relays posts the oracle ignores", RC, "            if (ts <= lastRateTs || rate < 1e9 || rate > 1e27) return;\n", "\n"),
    ("reactive: coverDebt pays nothing", RC, "        _coverDebt();\n", "\n"),
    ("reactive oracle: coverDebt pays nothing", RNO, "        _coverDebt();\n", "\n"),
    ("reactive trigger: coverDebt pays nothing", RT, "        _coverDebt();\n", "\n"),
]

TEST_CMD = [
    "forge", "test",
    "--no-match-path", "test/fork/*",
    "--no-match-contract", "HeadlineForkTest",
]
ENV = dict(os.environ, FOUNDRY_INVARIANT_RUNS="48", FOUNDRY_INVARIANT_DEPTH="40", FOUNDRY_FUZZ_RUNS="64")


def run(label, path, old, new):
    full = os.path.join(C, path)
    src = open(full).read()
    n = src.count(old)
    if n != 1:
        return ("MISSING", f"pattern found {n}x")
    open(full, "w").write(src.replace(old, new))
    try:
        t = time.time()
        p = subprocess.run(TEST_CMD, cwd=C, env=ENV, capture_output=True, text=True, timeout=900)
        out = p.stdout + p.stderr
        if "Compiler run failed" in out:
            return ("COMPILE", "mutant doesn't compile")
        failing = [l.strip() for l in out.splitlines() if l.strip().startswith("[FAIL")]
        status = "KILLED" if p.returncode != 0 else "SURVIVED"
        detail = f"{len(failing)} failing, {time.time() - t:.0f}s"
        if failing:
            detail += "; e.g. " + failing[0][:110]
        return (status, detail)
    finally:
        open(full, "w").write(src)


def main():
    only = sys.argv[sys.argv.index("--only") + 1] if "--only" in sys.argv else None
    rows = []
    for label, path, old, new in MUTANTS:
        if only and only not in label:
            continue
        status, detail = run(label, path, old, new)
        rows.append((label, path, status, detail))
        print(f"{status:9} {label:45} {detail}", flush=True)
    killed = sum(r[2] == "KILLED" for r in rows)
    total = sum(r[2] in ("KILLED", "SURVIVED") for r in rows)
    lines = [
        "# Mutation testing",
        "",
        "Targeted mutants: each breaks one safety rule in the contracts. Run: `python3 tools/mutation/mutate.py`.",
        "Test command: `forge test` without fork suites (invariants at 48 runs x 40 depth, fuzz 64 runs).",
        "",
        f"**Score: {killed}/{total} killed.**",
        "",
        "| Mutant | File | Result | Detail |",
        "|---|---|---|---|",
    ]
    lines += [f"| {l} | `{p}` | {s} | {d.replace('|', '/')} |" for l, p, s, d in rows]
    if not only:
        open(os.path.join(ROOT, "docs", "MUTATION.md"), "w").write("\n".join(lines) + "\n")
    print(f"\nscore {killed}/{total}")
    sys.exit(0 if killed == total else 1)


if __name__ == "__main__":
    main()
