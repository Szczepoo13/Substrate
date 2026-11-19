# Hookathon judging: what we are scored against

Source: Atrium "Hookathon Guidelines & Process" and "Background & Incentives" (UHI11), verbatim in `docs/ATRIUM_GUIDELINES.md`. Dates: `docs/DEADLINES.md`.

## 1. Binary qualifications (fail any one = not judged)

| # | Criterion | Our status / action |
|---|---|---|
| B1 | **Public GitHub repo**, link points at the right branch | Make it public before submitting; submit the `main` link |
| B2 | **Demo video ≤ 5 min, no AI voices** (judges stop at 5:00) | Record in our own voice (Loom/OBS). Using an AI voice also bars us from Demo Day |
| B3 | **Valid Uniswap v4 hook** | `SubstrateMandateHook` (BaseHook, 4 flags) |
| B4 | **Functional code written during the Hookathon** | All code is new from 01.11.2026; git history shows it |
| B5 | **README lists partner integrations and WHERE they are in code** (or says "No partner integrations"). Future plans don't count and **must not be mentioned for judging** | README section "Partner integrations" with file paths, for **Reactive Network** only once it actually runs. Keep the "after the hackathon" plans out of the judging part of the README |
| B6 | New code for returning teams | n/a (first Hookathon) |
| B7 | **Originality, no copied code** unless clearly credited | README "Credits": Uniswap v4-template, OZ uniswap-hooks (`BaseHook`, `CurrencySettler`), v4-core/periphery libs, hookmate. Don't copy workshop code |
| — | Either **unit tests OR a frontend** (testnet is not required) | We have both: `forge test` (unit + fork + invariants) and `apps/web` |

## 2. Scored evaluation (0–5 each, weighted)

| Criterion | Weight | What it means for us |
|---|---|---|
| **Original Idea** | **30%** | Novelty for Uniswap/DeFi. Pitch it as a *pool-bound mandate* (curator/allocator, Morpho-style) enforced on every LP move. Answer "why not in the vault?" up front (v4 has no built-in oracle, LP gating, mandate bound to the pool), and contrast with v3 vaults that do TWAP-deviation checks (e.g. Charm) |
| **Unique Execution** | **25%** | Architecture, integrations, optimisations, UX: pool-local price memory (EMA + prev-close, one packed slot), NAV band from ERC-4626, ENFORCE/SHADOW twin, soft rejects with decoded `WrappedError` receipts, Reactive cross-chain NAV, gas report |
| **Impact** | **20%** | Value to users/Uniswap: projects can hand liquidity to MMs or AI agents without trusting them; KPIs anyone can recompute from logs |
| **Functionality** | **15%** | Does it work, and is it robust and complete: green tests, invariants I1–I6, `make demo` end-to-end, testnet addresses |
| **Presentation Pitch** | **10%** | Clarity of the video |

Max score = 5.0. Idea + execution = 55% of the score, so the pitch must make the novelty obvious in the first minute.

## 3. Video checklist (≤ 5:00)

Required content: **the problem**, **how the hook works**, **how it compares to existing solutions**.

- [ ] 0:00–0:45 Problem: LP rebalancing is trusted today (MMs, ALMs, AI agents); the pool can't say no
- [ ] 0:45–1:45 How it works: curator → mandate → hook checks every add/remove; price memory; NAV band
- [ ] 1:45–3:45 Live demo: push in block N → AI agent plan in N+1 → ENFORCE **REJECTED** (with reason and values) vs SHADOW executes → "$ blocked" counter → leaderboard → `migrateTo`
- [ ] 3:45–4:30 Comparison: v3 vaults (Charm/Arrakis/Gamma) vs hook-level enforcement; why it has to be v4
- [ ] 4:30–5:00 Tests/invariants, Reactive integration (real tx hashes), testnet address, repo link
- [ ] Own voice, no AI voice. Under 5:00. Link accessible to everyone (YouTube unlisted or Loom)

## 4. Submission form checklist

- [ ] Submission type: **"Uniswap Hook Incubator (UHI)"**
- [ ] Cohort: the **current** cohort (UHI11), since we are a current developer, not an alumnus
- [ ] Partners: select **only what is actually built** (Reactive Network, if both flows have run). Don't select anything we only plan to do
- [ ] Links: demo video + public repo (right branch)
- [ ] Use the **Project ID** from the proposal confirmation email (`HK-UHI#-####`) for both progress updates
- [ ] Only one person per team submits updates (we're solo)
- [ ] One final project per developer/team
- [ ] After submission the project appears at hooks.atrium.academy; to edit it, email team@atrium.academy

## 5. Prizes and perks (context)

- $15k+ in prizes (Uniswap Foundation + Atrium), split across several winners; sponsor track prizes on top (see "Sponsor Hooks").
- Grant providers and VCs attend Demo Day (11.12).
- Graduates get an NFT certificate, swag, and eligibility for future Hookathons.

## 6. Theme fit (Request for Hooks, `docs/ATRIUM_REQUEST_FOR_HOOKS.md`)

The UHI11 Hookathon theme is **"Active Management & Curation"**: *"empower curators and automated strategies to actively manage and rebalance liquidity positions directly through Hooks — pushing hook innovation toward curated, professionally managed liquidity that drives the next stage of on-chain capital allocation."* Substrate sits squarely on it; say so in the README's first lines and in the video's first minute.

| UHI11 theme idea | Substrate |
|---|---|
| Vault & Token-Gated Hooks: "LPs opt into whitelisted strategies" | Only factory vaults whose code is on a timelocked allowlist and that the curator approved can add or remove liquidity |
| Curated LP Network Hooks: "depositors follow professional managers who direct liquidity on their behalf" | Curator, owner and allocator roles (range bot, AI agent, greedy MM), and a leaderboard anyone can recompute from logs |
| Auto-Rebalancing Hooks: "auto-rebalance positions using offchain signals or oracle triggers" | Reactive Network re-centres bases when the price returns to NAV; NAV is relayed cross-chain from an ERC-4626 |
| Performance & Strategy Hooks: "performance fees, backtesting, and strategy migration for curators" | `migrateTo` (one-call strategy migration), the backtest and KPIs, $ saved measured against the SHADOW twin |

Reactive Network has no specific requests; its suggested uses include **Oracle Hooks**, **Permissioned Pool Hook**, **Liquidity Optimizations** and **Hook Safety as a Service**. Substrate is the first three. UHI10's theme (Sustainable Liquidity and MEV Protection) overlaps with the price memory's push-then-rebalance protection.
