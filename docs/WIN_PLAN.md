# Plan to win (UHI11 Hookathon), 20.11 → 03.12.2026

Built from seven independent reviews (a judge simulation against the rubric, a prize-track strategist, a Uniswap product manager, market and M&A research, a quant on "does it make money", an onboarding review, a sceptical VC plus protocol engineer, and a study of past winners). Sources for the rules: `docs/ATRIUM_GUIDELINES.md`, `docs/ATRIUM_REQUEST_FOR_HOOKS.md`, `docs/JUDGING.md`.

## Where we stand

Simulated score **3.75 / 5**: Idea 3.5 · Execution 4.5 · Impact 3.0 · Functionality 4.5 · Pitch 3.0.

Prizes in reach:

| Prize | Chance | Why |
|---|---|---|
| Main ranking | good | strong execution; weakest on Impact and Pitch |
| Uniswap theme track (UHI11: Active Management & Curation) | strong | the theme is literally "curators and automated strategies managing liquidity through hooks" |
| Reactive Network track | strong | two flows live cross-chain (3 s NAV relay, rebase trigger); a past solo winner took both a theme prize and the Reactive prize |
| Unichain track ("best innovation of any kind", lists *yield-bearing tokens*) | moderate | deployed on Unichain Sepolia, but every measured number comes from an Ethereum fork |
| Other sponsors | none | no real integration; selecting them would be dishonest |

What past winners had in common: a one-line pitch with a number in it, results recomputed from real on-chain data with one command, real integrations with tx links, one tight mechanism with a "why it must be a hook" argument, a short clear video, often a hosted site.

## Facts to use, and claims to avoid

Use (sourced in the agents' reports; re-check live before quoting):
- Curators already steward **$9.19B** of DeFi capital (Morpho alone $6.9B; Steakhouse, Gauntlet, Sentora), but **no one curates the LP rebalance**.
- Push-then-act losses keep happening: Gamma (Jan 2024, $3.4M per The Block, $6.18M per its post-mortem), and, checked 24.11 by decoding the receipts: Arrakis V1 (G-UNI) WETH/ENS (23 Aug 2026, 2.94 WETH, about $7k: the attacker pushed the tick to the minimum and `mint()` added the vault's liquidity there, the move the hook refuses; attack tx 0x6ae3af4b…, block 25,817,966). Not the hook's case, don't cite them as stopped: Visor OHM-ETH (25 Nov 2021, ~$0.98M per DefiLlama) and Float hypervisors (31 Aug 2026, 10.71 ETH) minted shares against the spot price without adding liquidity (share accounting); Alpha Homora V2 (23 Oct 2021, $147k) was MEV bots sandwiching users' `addLiquidity` through a router path without minimum amounts, not a managed vault. Not stopped by our rules, say so: Bunni v2 (Sep 2025, $8.4M) was a push plus a rounding bug on withdrawals, and exits are never blocked. Lazy Summer (Jul 2026, $6.04M) inflated an ERC-4626 share price: cite it for the oracle's growth cap, not for the band. (Removed 22.11: "a legacy Arrakis vault, Aug 2026, slot0": only a 2.94 WETH loss is reported, mechanism unconfirmed.) Arrakis now says its products "never value deposits or withdrawals off the instantaneous spot price": we make that a property of the pool.
- Uniswap Labs shipped agent skills incl. liquidity management (Feb 2026); agent-run vaults have since emptied: per DefiLlama (research of 22.11, recheck before quoting) Giza fell from a $45.6M peak (Jan 2026) to $13k and Almanak from $171M to $0.2M. (Removed 22.11: "$132M to under $2M in two months", no source found.) Capital doesn't trust agents yet: our pitch.
- An earlier UHI winner (Silicon Vision Fund, AI fund manager) listed "guardrails" as future work.

Avoid: "Arrakis was acquired" (it wasn't; the 2026 "Arrakis" raise is an unrelated AI startup) · "first TWAP / NAV check" · "first mandate hook" · "stops sandwiches" (it stops liquidity moving onto a pushed price) · "$225 is mainnet savings" · naming other UHI11 teams' designs unless verified.

## Progress (20.11)

Done: README first screen (diagram, glossary, why-now, prior art) · market framing with sources · replay's first minute (autoplay, chapters, plain verdict, one name for the twin) · Unichain framing · **study A** (sweep on the real bytecode: the attacker never profits on the protected pool, asserted) · **study B** (30 days of the real wstETH/WETH pool: an honest move held back 0.06% of the time, median 1 min) · **second asset** (sDAI headline suite) · **preflight SDK + MCP server** (live: predicted the chain's verdict) · splash and logo · 70/70 mutants · code review after each step.
Done 22.11: dashboard readability pass (three-step intro, defined terms, plain verdicts) · red-team items B1–B9 checked (no contract change; B1/B2/B4/B7 paths tested, R8–R10 documented and pinned) · `make claims` (15 guarantees → 26 tests, in CI) · Slither triage (0 High) · gas next to a hookless pool (+34% first swap of a block, +7% later) · **study C**, 200 random scenes (protected vault ahead in 96 of 100 attacks, never behind; zero-sum checked to a cent; this exposed and corrected a fee-accounting bias in study A, M6) · **20 prompt injections against the live Claude agent** (none moved a range; 17 over-sized plans, all refused) · **Mandate Replay** (engine matches the bytecode verdict for verdict and the Q32.32 memory bit for bit; the real wstETH/WETH pool's 8 most active LPs, 292 moves in 30 days: 0 held back by the price rules).
Next, from the 22.11 research (6 agents + a synthesis): 0 of 292 measures the cost of safety, not demand (no delegated capital or thin pool in that sample). Show demand with real history: (1) replay the Gamma gDAI-DAI exploit (Arbitrum v3 pool 0x9F934D552476c992De3751A4873f2C1fBEB032B2, attack blocks 166,873,292 and 166,875,329; gDAI is ERC-4626, so the full band applies); needs a generic ERC-4626 NAV source and real block timestamps in lp-data.ts; publish whichever way it comes out. (2) Bunni USDC/USDT v4, block 23,273,098, as the honesty test (our rules would not stop it). (3) the Arrakis-managed USDC/syrupUSDC v4 pool (delegated issuer capital). (4) Present 0/292 as "Cost of safety" next to the live refusal tx and explain the 292/292 range refusals up front. (5) Optional from 28.11: a separate `SubstrateOracle` (lending quote from the price memory, no hook change). Not before 03.12: hook changes, permissionless factory, multi-chain pool tables. Positioning: the curator's independent check on any operator, Arrakis included; first buyer: a yield-stablecoin or tokenized-fund issuer whose DEX liquidity someone else runs; they pay first for the record (a replay report), then a shadow pilot, then enforcement. The market is small today; say so.
Done 24.11 (after a judge-style review: "who uses it", "who pays", "small or scaled dollars", "README too dense", "known issues in the code"): **open pools** (`createOpenMandatePool`: anyone LPs, every factory vault still checked, a revoked one refused; invariants I1 to I7 on a closed and an open pool) · fixes R2, R3, R4, R9, R10 (tested, mutants added; the testnet keeps the 18.11 build) · the sweep **measured** on $10M, $50M and $100M vaults (11% push: $310,343 on $100M, no scaling left) · **mandate builder** (item 12) in the Playground: four price rules, the published replays rerun in the page (32 of 32 attack deposits, 0 of 292 real moves at the demo's rules), then played on the contracts in a new pool registered with the visitor's rules · README first screen rewritten for issuers, results condensed to one table (full write-up in docs/RESULTS.md), the gas cost in dollars (about $0.0001 per swap on Unichain).
Waiting on time: the live Reactive rebase with `needed=true` (NAV +10 bps relayed; the last +5 bps can be posted from 20.11 10:49 UTC, `make reactive-poke`, then a swap at NAV).
Open: TWAP-guard counterfactual (11), mandate builder (12), then Tier 4.

## The plan, in order

### Tier 0: pass/fail and the founder's own steps
- [ ] Make the repo public (private = disqualified), enable GitHub Pages (workflow ready), link the site at the top of the README.
- [ ] Progress Update 1 by **23.11**, Progress Update 2 by **30.11** (texts drafted for you).
- [ ] Video in your own voice, under 5:00, recorded around **01–02.12**.
- [ ] Submission: "Uniswap Hook Incubator (UHI)", cohort UHI11, partner **Reactive Network only**.

### Tier 1: biggest gain per hour (this week)
1. **README first screen** (3 h, Pitch +1, Idea +0.5): "Try it, no install" link first; the 8 plain lines; one Mermaid diagram of the whole system; a 6-term glossary (NAV, bps, NAV band, price memory, protected vs twin, base vs active); tests folded to one line; testnet tables moved to `docs/TESTNET.md`. The issuer-facing paragraph ("Token issuers hand millions … start in shadow mode, then switch to enforce").
2. **Market framing** (1 h): the curator-economy line, the incident list, the agent-trust line; prior-art table gains YieldAware (reads sUSDe NAV for fees), Satisfy (policy gate, hard reverts), HYDRA (counterfactual execution); soften the Cadra/Darwin row.
3. **Dashboard's first minute** (3 h, Pitch): autoplay; skip frames where nothing changes; chapter chips (Too narrow · Push, then rebalance · Sandwich · Oversized · Reactive); a one-line chart caption; the verdict line in plain words ("price vs its recent memory: 28 bps apart, limit 5"), formula under "All values"; one name for the twin everywhere.
4. **Reactive, the real thing** (2 h, Reactive track): NAV already raised +15 bps on Sepolia; one more poke ~12 h after the first, then a swap at NAV → `BaseRebased` with `needed=true` live. Add a proof table: origin tx → Reactscan → destination tx.
5. **Unichain framing** (1 h): sUSDe *is* the yield-bearing token Unichain asks for; one line that the price memory is time-weighted (τ = 10 min), so 1 s blocks don't weaken it.

### Tier 2: prove it makes money (Impact, the weakest line)
6. **Study A, sweep on the real bytecode** (0.5–1 day, measured): extend the playground world to record protected vs twin value and the attacker's PnL; sweep push 5–100 bps × range width × size. Publish "harm vs push", the attacker's break-even with and without the hook (with the hook it is always negative), and a TVL slider labelled "scaled ×k". Say plainly that the demo's own attack cost the attacker more in fees than it took.
7. **Study B, the cost of safety on real history** (done 22.11 as: the price rules over 30 days of the real wstETH/WETH pool, and a Mandate Replay of its 8 most active LPs' 292 real moves; they are 1-tick market makers, not ALM vaults, so the ALM replay below is still open: see "Next, from the 22.11 research") (1.5 days, measured; needs an archive RPC): replay real ALM rebalances (Arrakis, Gamma, Charm, ICHI vaults on wstETH/WETH or rETH/WETH, NAV from the LST contract) through the hook's rules: % refused by reason, how long until the move would pass, fees forgone, harm avoided. Publish whatever sign it comes out with. This answers the first question any PM or engineer asks: "does it brick honest market making?"
8. **Report value in bps of TVL**, every figure tagged *measured*, *modelled* or *scaled*.

### Tier 3: product "wow" (Idea, Impact)
9. **Preflight SDK + agent tool** (1 day): `canRebalance(plan)` simulates `setActive` with `eth_call` and returns the decoded verdict; a TypeScript package and an MCP tool so any ALM or AI agent asks the pool before signing. No contract change.
10. **Second asset** (3 h): sDAI/DAI (or sUSDS/USDS) on the mainnet fork with the same bytecode: "any ERC-4626 fair value".
11. **TWAP-guard counterfactual** (1–2 h): on the live attack tx, show what a 30-min TWAP guard would have said (it approves; the hook refuses).
12. **Mandate builder in the Playground** (1 day): a curator moves band, deviation and width and sees policy cost vs $ blocked; "start in shadow mode, then enforce".

### Tier 4: only with time left
- R1 (clamp the price memory per second) and R2 (gas-capped band read), then redeploy and rerun invariants and mutation tests (6–8 h).
- A Chainlink/wstETH oracle adapter with a fork test (4–6 h).
- Not now: a mainnet deploy (would only be honest as "unaudited beta"), vault shares / performance fees (outside SPEC scope), a mandate marketplace (roadmap only, and future plans don't count for judging).

### Don't adopt
Fee-based protection (becomes "another dynamic-fee hook"), strategy logic inside Reactive (we guard allocators, we don't become one), KYC gating, IL insurance, gamified leaderboards, other teams' framings.

## Calendar

| Dates | Work |
|---|---|
| 20–22.11 | Tier 1 (1–5); Reactive second poke and live rebase |
| 23.11 | **Progress Update 1** |
| 23–27.11 | Tier 2 (6–8), SDK (9) |
| 28–30.11 | Tier 3 (10–12) |
| 30.11 | **Progress Update 2** |
| 01–02.12 | video, README final pass, hosted site check, repo public |
| 03.12 | **submit** (11:59 pm PT = 08:59 CET on 04.12) |
| 11.12 | Demo Day (live: stage replay, playground, On testnet NAV read; pre-recorded clip of the Claude attack as fallback) |

Target after Tiers 1–3: Idea 4.3 · Execution 4.7 · Impact 4.0 · Functionality 4.7 · Pitch 4.3 ≈ **4.4 / 5**.
