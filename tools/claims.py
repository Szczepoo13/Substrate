#!/usr/bin/env python3
"""`make claims`: every guarantee the README makes, the Foundry tests that check it, and whether they pass now.

Runs the named tests once (local chain only, no RPC), prints a Markdown table and exits non-zero if any claim
fails or names a test that doesn't exist.
"""
import json
import subprocess
import sys
from pathlib import Path

CLAIMS = [
    ("Swaps are never blocked, even with a broken, reverting, absurd or gas-burning oracle",
     ["invariant_I3_BeforeSwapNeverReverts", "test_SwapNeverBlockedWhenOracleReverts", "test_SwapNeverBlockedAtExtremeRates",
      "test_R2_GasBurningOracleCantBlockASwap"]),
    ("The owner can always withdraw: pushed price, stale oracle, any allocator",
     ["invariant_I2_OwnerWithdrawAlwaysSucceeds", "test_OwnerExitAlways", "test_OwnerExitWithStaleOracle", "test_MigrationNotBlockable"]),
    ("Only the owner moves inventory out of a vault", ["invariant_I1_OnlyOwnerMovesInventoryOut"]),
    ("Push in block N, rebalance in block N+1: refused", ["test_Preset_PushThenNextBlock"]),
    ("Push and rebalance in the same block (a sandwich): refused", ["test_SameBlockPush", "test_Preset_SameBlock"]),
    ("The same move once the price has held 30 minutes: approved", ["test_Preset_PriceHeld"]),
    ("Every accepted add covers price, memory and NAV and passed the price checks",
     ["invariant_I4_AcceptedAddsContainAndPassPriceChecks"]),
    ("The active range stays within base / r", ["invariant_I5_ActiveBelowBaseOverR", "test_RatioUsesPostDelta"]),
    ("The owner-exit flag can never authorise an add", ["invariant_I6_OwnerExitNeverAuthorisesAdd", "test_OwnerExitOnAddRejected"]),
    ("The unprotected twin executes what the hook refuses", ["test_ShadowExecutes"]),
    ("The attacker never profits on the protected pool, and the protected vault never ends behind its twin (42 scenes on four vault sizes, about $2M to $100M, each measured)",
     ["test_SweepAttackNeverPaysOnTheProtectedPool"]),
    ("Over 100 random attacks the attacker never profits on the protected pool, and only pushes within tolerance pass",
     ["test_SeedsFastAttacksNeverPay"]),
    ("New vault code waits 7 days, and re-queueing can't restart the wait. In a closed pool only admitted code can add liquidity",
     ["test_TimelockedImplementation", "test_CloneOfOtherImplRejected", "test_R3_QueueRefusesAListedHash", "test_ClosedPoolRefusesOutsideLps"]),
    ("In an open pool anyone may provide liquidity, and every vault the factory made is still checked: a revoked one is refused, not waved through",
     ["invariant_I7_OutsideLpsNeverTouchTheMandate", "test_VaultStillUnderTheMandate", "test_RevokedVaultIsNotAnOutsider"]),
    ("Capital under a mandate migrates only to a vault on the same pool, never onto the unprotected twin",
     ["test_R10_MigrateOnlyWithinTheSamePool"]),
    ("Only Reactive's callback proxy can set NAV or trigger rebases", ["test_ReactiveReceiverAuth", "test_ReactOnlyFromSystem"]),
    ("NAV growth is capped per day, and a zero or absurd NAV is ignored", ["test_DonationCapped", "test_ZeroNavIgnored"]),
    ("A push price feed (RedStone, Chainlink) can be a pool's reference with no hook change, and a stale or broken feed fails closed",
     ["test_HookUsesTheFeedUnchanged", "test_UnusableAnswersAreIgnoredNeverStored", "test_RedStoneAdapterById"]),
]

ROOT = Path(__file__).resolve().parent.parent


def main() -> int:
    names = sorted({t for _, ts in CLAIMS for t in ts})
    cmd = [
        "forge", "test", "--json",
        "--match-test", f"^({'|'.join(names)})\\(",
        "--no-match-path", "test/fork/*",
        "--no-match-contract", "HeadlineForkTest|HeadlineSdaiForkTest",
    ]
    out = subprocess.run(cmd, cwd=ROOT / "contracts", capture_output=True, text=True)
    try:
        suites = json.loads(out.stdout[out.stdout.index("{"):])
    except ValueError:
        sys.stderr.write(out.stdout + out.stderr)
        return 2
    status: dict[str, bool] = {}
    for suite in suites.values():
        for sig, r in suite.get("test_results", {}).items():
            name = sig.split("(")[0]
            status[name] = status.get(name, True) and r.get("status") == "Success"

    ok_all = True
    print("| Guarantee | Checked by | Now |")
    print("|---|---|---|")
    for claim, tests in CLAIMS:
        missing = [t for t in tests if t not in status]
        ok = not missing and all(status[t] for t in tests)
        ok_all &= ok
        cell = ", ".join(f"`{t}`" for t in tests)
        print(f"| {claim} | {cell} | {'PASS' if ok else 'FAIL' + (' (missing: ' + ', '.join(missing) + ')' if missing else '')} |")
    print(f"\n{sum(1 for _ in CLAIMS)} guarantees, {len(names)} tests, {'all pass' if ok_all else 'SOME FAIL'}.")
    return 0 if ok_all else 1


if __name__ == "__main__":
    sys.exit(main())
