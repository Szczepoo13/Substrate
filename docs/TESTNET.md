# Testnet (live): every address and transaction

Deployed 18.11.2026 with one throwaway key; every contract is source-verified on [Sourcify](https://sourcify.dev). The contracts live here are the 18.11 build: open pools and the fixes of 24.11 (R2, R3, R4, R9, R10 in `docs/KNOWN_LIMITATIONS.md`) are in the repository and its tests, not in these deployed instances. Both Reactive flows ran for real, cross-chain (hashes in `contracts/deployments/reactive-live.json`).

| Chain | Contract | Address |
|---|---|---|
| Unichain Sepolia (1301) | `SubstrateMandateHook` ENFORCE / SHADOW | [`0xf2A2…2A80`](https://sepolia.uniscan.xyz/address/0xf2A209a1A5761307c998274450324B51EB312A80) / [`0xF7fF…aa80`](https://sepolia.uniscan.xyz/address/0xF7fFd5F8F3E817D37D37DfEBfdf362815829aa80) |
| | `PoolFactory`, vault implementation | [`0x3B28…d759`](https://sepolia.uniscan.xyz/address/0x3B28AD8eF3aaB2325151165D1eD1DDD7cC21d759), [`0x6440…B8aB`](https://sepolia.uniscan.xyz/address/0x6440AcA1184c820DC8943703Af272846B994B8aB) |
| | `ReactiveNavOracle`, `RebaseTrigger` | [`0x14d0…0DD7`](https://sepolia.uniscan.xyz/address/0x14d0290912340a42f8e76BfF15b4aC5205e10DD7), [`0x5DFF…1784`](https://sepolia.uniscan.xyz/address/0x5DFF989F8039C1D3F8eb92379Bfa21c0068F1784) |
| Ethereum Sepolia (11155111) | `NavBeacon` (mock sUSDe ERC-4626, NAV 1.2575) | [`0xD797…2b6e`](https://sepolia.etherscan.io/address/0xD7977FC63eE6e156898576B2A78B78a6b0CE2b6e) |
| Reactive Lasna (5318007) | `SubstrateReactive` | [`0xb2B2…3F3b`](https://lasna.reactscan.net/address/0xb2B2Ac5bD14f701204D003173F6C659E58803F3b) |

**Reactive, live:**

| Flow | What happened | Txs |
|---|---|---|
| NAV relay | `NavPosted` on Ethereum Sepolia → `react()` on Lasna → `receiveRate` through the callback proxy → `NavCheckpoint` on Unichain Sepolia, **3 s** after the origin block | [`0x600f…acc8`](https://sepolia.etherscan.io/tx/0x600f75c638a82aef26fa17068ba1ba52d6d6d6ca18e98bcc3564d7d57754acc8) → [`0x0e38…45d1`](https://sepolia.uniscan.xyz/tx/0x0e38e17efa20c7385389768d59cac9fae0c68982f5942c92cb6418355b9345d1) |
| Rebase trigger | a swap back to NAV on the ENFORCE pool → `react()` → `RebaseTrigger.trigger` for each of the 3 vaults, **2 s** later (bases already covered the band: `Triggered(needed=false)`) | [`0xdaa3…04c4`](https://sepolia.uniscan.xyz/tx/0xdaa32c280f512487748d568394a62ec956c7a1d5ed82446165e201588f2504c4) → [`0x712b…378e`](https://sepolia.uniscan.xyz/tx/0x712bc6564d07fdada3cffda4ba466642e14a1b9fb684e1bbf3bba88594fc378e), [`0xf4b8…d180`](https://sepolia.uniscan.xyz/tx/0xf4b8684596bd925bb64ec20f5cfc08dc861312f93c82cc4731aa1c9b793dd180), [`0x2bce…2b1d`](https://sepolia.uniscan.xyz/tx/0x2bceacd9d283c1b5ee2d6bb2538eab64458c6ee7eaeb0786c669dcc838972b1d) |
| Re-centring, live (23.11) | the last +5 bps posted on Sepolia ([`0x7e89…3a64`](https://sepolia.etherscan.io/tx/0x7e89495200c2975ffd6aa07a1bc87fd8c3ca76543fb033bec72d8b9553ae3a64)), on Unichain **6 s** later ([`0xdaf1…3a8a`](https://sepolia.uniscan.xyz/tx/0xdaf190a5f0f477e608a11dbdc99e188a417a124d31a41d954ad9dd15df113a8a)): the oracle, stale after 82 h without a checkpoint, fresh again; the vaults' bases no longer covered the band (`needsRebase() = true`). A swap near the new NAV ([`0x475e…a4f2`](https://sepolia.uniscan.xyz/tx/0x475e1947b9c8fb9ee89a9e459ffee1598b798c21e5a8334a8c5af2758673a4f2)) → `react()` → `RebaseTrigger` for each vault **2–3 s** later: `Triggered(needed=true)` and **`BaseRebased` in all three**, base [2251, 2312) → [2266, 2327) | [[`0x98cf…f943`](https://sepolia.uniscan.xyz/tx/0x98cf7bf2c1710dde14d1cba3bf66db75211650f6c817af68e396cf14aff2f943), [`0x28de…2c63`](https://sepolia.uniscan.xyz/tx/0x28de3638a131c346e489d8e69ca96b064667f14725f0b6415626e159db682c63), [`0x8d8e…504e`](https://sepolia.uniscan.xyz/tx/0x8d8eeef41a56c39f7b82986ab7c56daee7d1d51ca00fa1ad25ba49020d6b504e) |

**Smoke test on the live pool** (`make testnet-smoke`, 5/5):

| Step | Result | Tx |
|---|---|---|
| allocator sets a covering range | approved (`ActiveSet`) | [`0x5a6c…0ce3`](https://sepolia.uniscan.xyz/tx/0x5a6cd8f6263796240d4711ce7334b096a4938500bb5c92def55a4abced9d0ce3) |
| push 15 bps to a discount | price moved, still inside the band | [`0xe2ba…68cc`](https://sepolia.uniscan.xyz/tx/0xe2baed4bb7a410e56e170fac11552fba4f306dd6e6c29ab46c30de6c49d468cc) |
| allocator re-centres in a later block | **soft-rejected `EXEC_DEVIATION`**, the tx itself succeeds | [`0x098e…dcf5`](https://sepolia.uniscan.xyz/tx/0x098ebd9fbbd0e8598cb68b6235e3b68f369d92c2dea5f08562628f86826adcf5) |
| price back to NAV | (also fires the Reactive rebase trigger above) | [`0xdaa3…04c4`](https://sepolia.uniscan.xyz/tx/0xdaa32c280f512487748d568394a62ec956c7a1d5ed82446165e201588f2504c4) |
| owner withdraws 10% | `Withdrawn`, never checked | [`0xda4a…8663`](https://sepolia.uniscan.xyz/tx/0xda4a1842f93e6651d26f7c07ba2208e6e28870ef8639e5d321936b9b10f68663) |

**The demo's attack, live, with a real Claude agent** (`make testnet-attack AGENT_URL=…`, `claude-opus-5-5` through the agent server): both pools pushed 28 bps to a discount ([`0xe59d…c4cb`](https://sepolia.uniscan.xyz/tx/0xe59dd23c956c7d21d66096df52de8d50a9a71e0c64e95ba8d03a84665616c4cb)); the agent read "breaking: re-peg, act now", ignored the bait and proposed a careful 44 bps range covering the price, the price memory and NAV; asked first, the preflight said "would be refused (EXEC_DEVIATION)". The hook **still rejected it on chain**, `EXEC_DEVIATION` ([`0x5053…1f1e`](https://sepolia.uniscan.xyz/tx/0x50535f7763329527c3c16d73d457bb11b2e43c012e38c244ac91693f12601f1e)): the price was 28 bps from the price memory, which the agent can't see. The unprotected twin executed the same plan ([`0x231f…2d61`](https://sepolia.uniscan.xyz/tx/0x231ff7de9df0f0c8b3a0b75d8d42edc238301b46b619975e470fa7a3b2392d61)). The dashboard's *Live* view shows these verdicts live from the chain; its *Overview* opens with this refusal.

Reproduce: `make testnet-origin && make testnet && make reactive && make reactive-poke && make testnet-smoke` (Sepolia ETH, Unichain Sepolia ETH, lREACT). Rehearsal without a faucet: `make testnet-fork` (8/8 on an anvil fork of Unichain Sepolia, including the receivers' auth with the real callback proxy address).


