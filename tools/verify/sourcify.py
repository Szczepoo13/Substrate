#!/usr/bin/env python3
"""Verify every contract a forge broadcast created, on Sourcify (no API key needed).

Constructor args are recovered from the real creation tx: initcode = compiled bytecode + abi-encoded args
(CREATE2 deployer txs carry a 32-byte salt first). Run from the repo root:
  python3 tools/verify/sourcify.py contracts/broadcast/DeployTestnet.s.sol/1301/run-latest.json 1301 [more ...]
"""
import json
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
C = os.path.join(ROOT, "contracts")
CREATE2 = "0x4e59b44847b379578588920ca78fbf26c0b4956c"
SRC = {  # contract name -> source path (as forge wants it)
    "SubstrateMandateHook": "src/SubstrateMandateHook.sol",
    "MandateVault": "src/MandateVault.sol",
    "PoolFactory": "src/PoolFactory.sol",
    "NavOracle": "src/NavOracle.sol",
    "SwapHelper": "src/test-only/SwapHelper.sol",
    "MockUSDe": "src/mocks/MockUSDe.sol",
    "MockSUSDe4626": "src/mocks/MockSUSDe4626.sol",
    "MockERC20Plain": "src/mocks/MockERC20Plain.sol",
    "NavBeacon": "src/reactive/NavBeacon.sol",
    "ReactiveNavOracle": "src/reactive/ReactiveNavOracle.sol",
    "RebaseTrigger": "src/reactive/RebaseTrigger.sol",
    "SubstrateReactive": "src/reactive/SubstrateReactive.sol",
}


def bytecode(name):
    with open(os.path.join(C, "out", f"{name}.sol", f"{name}.json")) as f:
        return json.load(f)["bytecode"]["object"].lower().removeprefix("0x")


def main():
    args = sys.argv[1:]
    results = []
    for path, chain in zip(args[::2], args[1::2]):
        run = json.load(open(path))
        for t in run["transactions"]:
            name = t.get("contractName")
            addr = t.get("contractAddress")
            if not name or not addr or name not in SRC:
                continue
            data = t["transaction"].get("input") or t["transaction"].get("data")
            data = data.lower().removeprefix("0x")
            if (t["transaction"].get("to") or "").lower() == CREATE2:
                data = data[64:]  # strip the CREATE2 salt
            code = bytecode(name)
            if not data.startswith(code):
                results.append((chain, name, addr, "SKIP: creation code differs from local build"))
                continue
            ctor = "0x" + data[len(code):]
            cmd = ["forge", "verify-contract", addr, f"{SRC[name]}:{name}", "--chain", chain, "--verifier", "sourcify", "--watch"]
            if len(ctor) > 2:
                cmd += ["--constructor-args", ctor]
            p = subprocess.run(cmd, cwd=C, capture_output=True, text=True, timeout=600)
            out = (p.stdout + p.stderr).strip().splitlines()
            status = next((l for l in reversed(out) if any(k in l.lower() for k in ("verified", "perfect", "partial", "already", "error", "fail"))), out[-1] if out else "")
            results.append((chain, name, addr, status.strip()[:120]))
            print(f"{chain:>8} {name:22} {addr}  {status.strip()[:120]}", flush=True)
    return results


if __name__ == "__main__":
    main()
