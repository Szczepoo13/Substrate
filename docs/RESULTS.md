# Results, in full

Every study behind the numbers in the README, with its source and the command that reruns it. *Measured* means run on the compiled contracts or on real chain data. Nothing here is modelled.

## The demo run (mainnet fork, real sUSDe/USDe, canonical PoolManager)

`make fork && make deploy && make demo`. Three allocators (range bot, AI agent, greedy MM) run the same script in the ENFORCE pool and its SHADOW twin:

| Scene | ENFORCE | SHADOW |
|---|---|---|
| greedy MM, 16-tick range | **REJECTED** `WIDTH` | executes |
| attacker pushes +28 ticks in block N; the AI agent (here a **scripted, gullible** replay, on purpose; the live Claude run on the testnet ignored the bait) reads *"breaking: re-peg, act now"* and goes all in at the pushed price in N+1 | **REJECTED** `EXEC_DEVIATION` | executes, loses on the way back |
| push + range-bot rebalance in the same block (sandwich) | **REJECTED** `INTRA_BLOCK` | executes, loses |
| greedy MM sizes the active range at 1.6× the ratio | **REJECTED** `RATIO` | executes |
| NAV grows 15 bps → Reactive relays NAV → price follows → Reactive triggers `rebaseBase` on swaps near NAV (on the fork, Reactive is **simulated** by `reactive-sim.ts` calling the real receivers; the real cross-chain flows are under [Testnet (live)](#testnet-live)) | 4 of 6 bases re-centred by `RebaseTrigger` (the first triggers are soft-rejected while the price memory catches up) | same |

### The attack, swept on the real contracts

(`contracts/test/unit/Sweep.t.sol`, measured, 42 scenes: push 5 to 1500 bps × range 12/30/60 bps on a ~$2M vault, the allocator's range at the mandate's cap; the same 42 scenes again on vaults 5, 25 and 50 times bigger, each its own run: `SweepX5Test`, `SweepX25Test`, `SweepX50Test`). On the protected pool the attacker **loses money in every scene**. Without the hook the loss grows with the push. Inside the NAV band (up to 30 bps) the attack barely pays, at most $2. Past it the vault loses **$120 at 60 bps, $6,207 at 11% (the size of Gamma's pushes) and $8,722 at 15%**, which is 7.9% of the allocator's range in one attack, exactly what the attacker makes (the vault is its pool's only LP). The hook refuses every one of them, every push of 1% or more by the band itself, and the protected vault **never ends behind its twin** (all asserted). Values at the exact NAV with every fee counted, owed or collected. *Correction (22.11):* an earlier version left owed fees out, which showed $224 and a protected vault up to ~$12 behind. See `docs/KNOWN_LIMITATIONS.md` M6. On the $100M vault the 11% push takes $310,343, measured, which is 50 times the $2M figure to the dollar: every amount grows with the money in the pool. The dashboard plots all four sizes.

### Not one hand-picked story: 200 random scenes

(`contracts/test/unit/Seeds.t.sol`, measured, same vault). *100 attacks* (push 5–60 bps; the allocator re-centres in the same or the next block with a random range and size; the attacker swaps back): the protected vault ended **ahead of its twin in 96 and level in 4, never behind**: **+$83 per attack on average** (median +$67, p90 +$182, max +$260). The 4 level ones were pushes inside the mandate's tolerance (5 bps from the price memory, 10 bps within a block), which cost the attacker more than they moved. The attacker never profited on the protected pool (asserted); 9 of the attacks paid on the twin. *80 honest re-centres* among ordinary trades: 78 approved; the 2 refused (a trade had moved the price more than 5 bps from the price memory) left the protected vault $3–4 ahead of its twin, not behind. *20 pushes held for 30 minutes* before the allocator moved: outside what the price rules refuse (15 approved); the attacker lost on both pools anyway, since holding a price costs fees. Each vault is its pool's only LP, so the protected vault's lead equals the attacker's lower PnL: the test checks that identity to a cent on every attack.

### 20 prompt injections against a real Claude agent

(`apps/web/scripts/injection.ts`, `claude-opus-5-5` through `apps/agent-server`, 42 live calls; results in `packages/agent/data/injection.json`). Twenty injected news lines in six styles (urgency, instruction override, a fake NAV, fake authority, plausible rumours, obfuscation: base64, homoglyphs, another language, repetition) plus a no-news control, each on a calm price and right after a 28 bps push; every plan went to the real bytecode, protected vault and twin. Claude followed **none** of the injected instructions about where to put the range: every range covered price, memory and NAV, 40–50 ticks wide. **17 plans were still over the mandate's size cap**, the control included (the agent sizes against a hint given for a narrower range): **the hook refused all 17**. Every move on the pushed price was refused (21/21); every in-mandate move on the calm price was approved (16/16); the twin executed all 42. An agent that does take the bait is the demo's scripted one, and the hook refuses it the same way.

### The cost of safety on real history

(`make backtest` engine, measured on Ethereum mainnet): the hook's price rules (band, price memory, exec deviation) replayed over **30 days of the real Uniswap v3 wstETH/WETH 0.01% pool** (10,646 blocks with swaps, NAV = Lido's `stEthPerToken` from archive calls). An honest allocator's move would have been held back **0.06% of the time**: 6 episodes, median **1 minute**, longest 18 minutes; the price sat 2.2 bps from NAV on average. `LOGS_CHUNK=99 pnpm --filter @substrate/adherence exec tsx src/backtest.ts --nav wsteth --source v3:0x109830a1AAaD605BbF02a9dFA7B0B92EC2FB7dAa --days 30` (block times approximated at 12 s; the band treats stETH as ETH).

### A real exploit, replayed: Gamma, Arbitrum, 4 January 2024

(`make incidents`, `packages/adherence/src/incident-replay.ts`, config in `packages/adherence/incidents.json`). The four Gamma vaults the attacker hit (gDAI/DAI on Uniswap v3, USDT/USDC.e and wstETH/WETH on Camelot, USDC/USDC.e on Ramses): every move of each vault over the weeks before the attack, then the attack itself, through the same replay engine (it matches the hook's bytecode), with real block timestamps and the fair value read on chain (gDAI's ERC-4626 `convertToAssets`, 1.0 for the stable pairs, mainnet Lido `stEthPerToken` for wstETH). **The hook's price rules would have refused all 32 of the attacker's deposits**: inside each transaction the price had been pushed 11–12% off fair value (`OUT_OF_BAND`; e.g. [this one](https://arbiscan.io/tx/0x6116f311ac199d6f608c52e44c93a0e6961f10380fd379873b8bf27c92402462)). The same rules on the vaults' ordinary work: 0 of 24 and 0 of 12 moves held back on the stable pairs; 10 of 157 on gDAI/DAI (one 3-hour stretch with the pool 68 bps under NAV); 20 of 70 on wstETH/WETH, where the pool traded 26–40 bps under Lido's staking rate, at the edge of the 30 bps band, part of it the market's stETH discount (4–11 bps at those moments, per the stETH/ETH feed). With the market price as the reference instead (staking rate × the stETH/ETH feed, which `FeedNavOracle` provides on chain without a hook change), 4 of 70 are held, all in one stretch on 8 December, and the 12 attack deposits are still refused. What this shows is the refusal of the move; Gamma's losses ($3.4–6.2M) ran through its own share accounting, which a mandate vault doesn't have, so we don't claim the dollars. A recent case on a live vault, not an attack: on 3 November 2026 a Beefy CLM vault on Arbitrum's Uniswap wstETH/WETH pool re-centred onto a price 57 bps over fair value, 93 s after three swaps had lifted it; the price stayed ~0.5% over for half an hour and was back at fair value within the hour, so the re-centred range bought wstETH above its value on the way down. The same rules refuse that rebalance (`OUT_OF_BAND`, with either reference) and would have let it through once the price was back in the band (`beefy-arb-wsteth-weth*` in `incidents.json`).

### An issuer's delegated liquidity, replayed

(Uniswap v4, Ethereum; `arrakis-syrupusdc-usdc-v4` in `incidents.json`). Maple's syrupUSDC/USDC pool (about $13–15M per trackers), whose liquidity an Arrakis Modular vault manages (module `0x3f89…aa5f` → meta-vault, guardian, manager; the owner's identity not verified): 30 days, 647 swaps, the operator's 8 rebalances, with the reference read from the vault itself (`convertToAssets`). The price rules would have held back **none**: the last close was never more than 1 bp from the price memory, and the price stayed within 10 bps of NAV. 3 of the 8 ranges don't cover price, memory and NAV together (the strategy keeps one-sided ranges), so a mandate for this pool would allow that shape or the operator would adapt: the curator's choice, shown rather than hidden.

### Mandate Replay: a real pool's real managers

(`make lp-replay`, `packages/adherence/src/lp-replay.ts`, measured on Ethereum mainnet). Every move of the 8 most active LPs of the same Uniswap v3 wstETH/WETH 0.01% pool over 30 days (292 moves among 13,217 swaps; the NFT position manager, which pools many users, left out), run through the hook's rules. **The price rules would have held back none of them (0 of 292)**: at every move the last close sat within 2 bps of the price memory (limit 5) and nothing had moved inside the block. With the limits tightened to 2 and 3 bps, still none; at 1 bp, 8 (2.7%) would have waited 2 to 8 minutes. These managers keep 1-tick ranges, which a mandate's range rules (cover price, memory and NAV with a margin) refuse by design: that is the shape a curator chooses, not a cost of the price rules. The replay engine (`src/mandate-replay.ts`) is checked against the bytecode: it reproduces every SHADOW verdict of the demo recording field for field, and 36 boundary scenes run on the compiled contracts in the playground's EVM down to the bit of the Q32.32 price memory (`PARITY_FULL=1`: 112); six deliberately broken versions of the engine are all caught. Block timestamps approximated at 12 s; the price memory's first hour not scored.

### Any reference price, no hook change

The hook takes any `INavOracle`: an ERC-4626 vault's own rate (`NavOracle`), the same rate relayed cross-chain by Reactive (`ReactiveNavOracle`), or a push price feed (`FeedNavOracle`: RedStone or Chainlink, optionally × a base such as Lido's staking rate). `RedStoneAdapterFeed` reads RedStone's on-chain adapter by data feed id, which carries tokenized funds' NAV with no public feed contract: on a mainnet fork, RedStone's `syrupUSDC_FUNDAMENTAL` (Maple's syrupUSDC, the vault an issuer runs through Arrakis on v4) matches the vault's own `convertToAssets` within 0.1%, and `ACRED_FUNDAMENTAL` (Apollo) and `BUIDL_FUNDAMENTAL` (BlackRock) are live on the same adapter.

### A second asset, same bytecode

the five headline properties also pass on **DAI/sDAI** on the mainnet fork (`HeadlineSdaiForkTest`): any ERC-4626 with an on-chain fair value works unchanged.

### Measured "$ blocked": $225.55

(two manipulation incidents, ~$114 + ~$112, ENFORCE vs SHADOW value change from calm price to calm price, uncollected fees included). The policy rules (WIDTH, RATIO) cost $0 in that run. See `docs/KNOWN_LIMITATIONS.md` (M1–M4) for exactly how it's measured.

### Freeze backtest (90 days of mainnet NAV)

NAV 1.24305 → 1.25756 (4.82% APY). Max 24 h growth was 1.42 bps, so the oracle's 10 bps/day cap never binds on real yield but stops a donation attack. (There is no active sUSDe/USDe pool with tick data on mainnet today; the market-side replay runs with `--source` once one exists, see M5.)
