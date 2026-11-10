# Spike (step 1): verified facts

Run: `cd contracts && forge test --match-contract SpikeTest -vv` (mainnet fork, block 26 385 000, chain id 1).

| # | Fact | Evidence |
|---|---|---|
| a | A hook revert reaches the caller as `WrappedError(target = hook, selector = beforeAddLiquidity, reason = hook's own revert data, details = HookCallFailed)`. `unlock` does **not** wrap: errors raised inside `unlockCallback` arrive raw. | `test_SpikeA_WrappedErrorDecode` |
| b | The fork uses the canonical PoolManager `0x000000000004444c5dc75cB358380D2e3dE08A90` (code present at chain id 1, nothing deployed locally); sUSDe/USDe pool initialises on it. | `test_SpikeBC_CanonicalInitAndOrientation` |
| c | USDe `0x4c9E…` < sUSDe `0x9D39…` ⇒ **currency0 = USDe**. Pool price = sUSDe per USDe = 1/NAV. NAV at the fork block = 1.257536 ⇒ **navTick = −2292**. A 30 bps discount of sUSDe is a **higher** tick (+30). | same test |
| d | Block/time control. In forge: `vm.roll`/`vm.warp`. On anvil: `evm_setAutomine false` + two txs + `evm_mine` ⇒ both txs land in one block (checked manually on a chain-id-1 fork: 2 txs in block 26 385 001). The "1-block arb pause" in scenarios = automine off, the arb bot skips one block. | `test_SpikeD_BlockControl` + manual anvil run |

RPC: `https://ethereum-rpc.publicnode.com` refuses archive reads; `https://eth.drpc.org` serves them (default in `.env.example`).
Local unit tests (chain 31337) use hookmate's **pre-built canonical PoolManager bytecode** (`V4PoolManagerDeployer`), so we never compile `PoolManager.sol`.
