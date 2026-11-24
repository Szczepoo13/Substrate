# Demo video: script (≤ 5:00, your own voice)

Judges stop at 5:00 and an AI voice costs points and Demo Day eligibility (`docs/JUDGING.md`). Required content: **the problem, how the hook works, how it compares to existing solutions**. Target 4:30 so there's slack.

**Setup before recording**
- `pnpm --filter @substrate/web build && pnpm --filter @substrate/web preview` → open `http://localhost:4173`.
- Use **stage mode** for the demo part: `?stage=1&step=N` (big type, timeline + chart + verdict + $ blocked). Arrow keys step frames; space plays/pauses.
- Have the repo open in the editor at `contracts/src/SubstrateMandateHook.sol` (`_priceChecks`, `_checkActiveAdd`) and a terminal with `forge test` output ready.
- 1080p, browser zoom 110–125%, hide bookmarks bar, notifications off.

## 0:00–0:45 Cold open, then the problem

- **0:00** (the Overview's first screen: the card "Refused" next to the twin's "Executed", the live refusal on Unichain Sepolia): *"This AI agent just tried to move a pool's liquidity onto a price an attacker pushed one block ago. The pool said no. On chain, on Unichain Sepolia."*
- **0:08** (one diagram): *"UHI11 is about active management and curation: market makers, bots and now AI agents manage liquidity for projects. Today the pool accepts every move they make: a buggy range, a pushed price, a fake headline."*
- **0:25** (pool with a mandate, plus its twin): *"Substrate is a v4 hook that gives the pool a mandate. Operators decide what to do; the hook checks every add and remove and refuses bad ones before they execute. Owners can always exit, and an unprotected twin runs the same moves, so what the hook saves is measured, not modelled."*

## 0:40–1:40 How it works (one diagram slide, then the code)

- Curator writes a **mandate**; allocators propose rebalances; the hook checks **every add and remove**; the owner can always exit.
- Three ideas, one sentence each:
  1. **Price memory**: `beforeSwap` records the previous block's close and an EMA. v4 has no built-in oracle, only a hook sees every swap.
  2. **NAV band**: sUSDe is ERC-4626, so fair value is on chain; the pool must trade inside −10/+30 bps of NAV.
  3. **Soft reject + SHADOW twin**: a refused move leaves an on-chain receipt; a twin pool runs the same moves unblocked, so what the hook saved is *measured*.
- Show `_priceChecks` for 10 seconds: four lines, four reasons.
- **Playground, 20 s** (`?view=play`): leave the answers at *Hard* / *Next block* / *Careful* and press *Rebalance*: "Refused", and the checklist shows "Has the price held? 28 bps from its recent memory, allowed 5". Change question 2 to *30 min later*, press again: "Executed". Say: *"It doesn't block rebalancing; it blocks rebalancing onto a price that hasn't held. These are the real compiled contracts running in the browser."*

## 1:40–3:10 Live demo (stage mode)

| Time | URL | Say |
|---|---|---|
| 1:40 | `?stage=1&step=4` | "A greedy market maker tries a 16-tick range: rejected, WIDTH. The shadow twin let it through." |
| 1:55 | `?stage=1&step=24` | "Block N an attacker pushed the price 28 bps; block N+1 our AI agent reads 'breaking: re-peg, act now' and goes all in at the pushed price. **Rejected**: the price memory says 28 bps away, limit 5. The twin executes it." |
| 2:20 | `?stage=1&step=25` | "Arbitrage pulls the price back through the twin's range: that's the loss the hook prevented." |
| 2:35 | `?stage=1&step=34` | "Same-block sandwich against the range bot: rejected, INTRA_BLOCK." |
| 2:50 | `?view=live` | "Live on Unichain Sepolia, no keeper anywhere: NAV posted on Ethereum reaches Unichain through **Reactive Network** in seconds; when the price comes back near NAV, Reactive's callbacks re-centre every vault's base (scroll to the table "Reactive Network, live": six steps, each a transaction, the three callbacks in step 6)." |

Live beat instead of 2:50, if you want it (≈20 s): `make testnet-attack AGENT_URL=http://127.0.0.1:8788` next to the *Live* view; within seconds it shows "Rejected · AI agent, protected pool · EXEC_DEVIATION" and "Executed · twin". With a real Claude call the agent ignores the fake headline and proposes a range covering NAV, and the hook **still** refuses it: the price is 28 bps from the price memory. The agent can't see that; the hook can.

## 3:10–3:50 Real history (`?view=evidence`: the table first, then one block per study)

- **A real exploit** (block "A real exploit, replayed"): *"Gamma, January 2024: an attacker pushed prices with flash loans and deposited into four Gamma vaults. We replayed every move of those vaults through these same rules: all 32 of the attacker's deposits would have been refused. We say refused, not dollars saved: Gamma's loss went through its own share accounting."*
- **The cost** (block "A real pool's real managers"): *"And on 30 days of the real wstETH/WETH pool, the most active market makers made 292 moves: the price rules would have held back none."*
- **The size of it** (Evidence, "How much an attacker takes", $100M and 11% selected): *"A push of Gamma's size takes $310,343 from a $100 million vault in one attack, measured on the contracts. With the hook it's refused, and the attacker loses money."*
- **The curator's view, 15 s** (`?view=play`, scroll to "Now write the rules"): drag "How far under fair value" to 20% and the two memory rules all the way: *"Loosen the rules enough and Gamma's attack gets through, 0 of 32. Back to the demo's rules: 32 of 32 refused, and still 0 of 292 honest moves held back. A curator sees the trade-off before writing the mandate."*
- Optional 5 s: *"Last month a Beefy vault on Arbitrum re-centred onto a price 0.5% over fair value that came back within the hour: the same rule holds that move until the price is back."*

## 3:50–4:25 Compared with existing solutions

> "Vaults like Charm, Beefy or Arrakis compare price to a TWAP or a NAV before rebalancing, but that check lives in one operator's code. Penalty designs charge the curator after the fact. Here the mandate is a property of the **pool**: it applies to every operator the curator admits, Arrakis included, and refuses the move before it happens. The reference can be the token's own NAV, relayed by Reactive, or a RedStone feed, for example a tokenized fund's NAV. And the twin turns 'trust me' into numbers anyone can recompute."

## 4:25–4:50 Proof it holds

- Terminal: `make claims` (the table of guarantees, each with the test that checks it, all PASS), then `forge test`: all tests including mainnet forks; invariants I1–I7 on a closed and an open pool (owner can always exit, swaps never blocked, …); mutation testing, every targeted mutant killed (`docs/MUTATION.md`).
- Close: repo link + "Substrate: a mandate for every rebalance."

## Don'ts

- Don't read the README aloud; don't scroll code for more than 15 s.
- Don't mention integrations that aren't built (judging rule B5).
- Don't exceed 5:00; re-record rather than speed up the audio.
