# Demo video: script (≤ 5:00, your own voice)

Judges stop at 5:00 and an AI voice costs points and Demo Day eligibility (`docs/JUDGING.md`). Required content: **the problem, how the hook works, how it compares to existing solutions**. Target 4:30 so there's slack.

**Setup before recording**
- `pnpm --filter @substrate/web build && pnpm --filter @substrate/web preview` → open `http://localhost:4173`.
- Use **stage mode** for the demo part: `?stage=1&step=N` (big type, timeline + chart + verdict + $ blocked). Arrow keys step frames; space plays/pauses.
- Have the repo open in the editor at `contracts/src/SubstrateMandateHook.sol` (`_priceChecks`, `_checkActiveAdd`) and a terminal with `forge test` output ready.
- 1080p, browser zoom 110–125%, hide bookmarks bar, notifications off.

## 0:00–0:45 Cold open, then the problem

- **0:00** (On testnet view, the live verdict "Rejected · AI agent, protected pool · EXEC_DEVIATION"): *"This AI agent just tried to move a pool's liquidity onto a price an attacker pushed one block ago. The pool said no. On chain, on Unichain Sepolia."*
- **0:08** (one diagram): *"UHI11 is about active management and curation: market makers, bots and now AI agents manage liquidity for projects. Today the pool accepts every move they make: a buggy range, a pushed price, a fake headline."*
- **0:25** (pool with a mandate, plus its twin): *"Substrate is a v4 hook that gives the pool a mandate. Operators decide what to do; the hook checks every add and remove and refuses bad ones before they execute. Owners can always exit, and an unprotected twin runs the same moves, so what the hook saves is measured, not modelled."*

## 0:40–1:40 How it works (one diagram slide, then the code)

- Curator writes a **mandate**; allocators propose rebalances; the hook checks **every add and remove**; the owner can always exit.
- Three ideas, one sentence each:
  1. **Price memory**: `beforeSwap` records the previous block's close and an EMA. v4 has no built-in oracle, only a hook sees every swap.
  2. **NAV band**: sUSDe is ERC-4626, so fair value is on chain; the pool must trade inside −10/+30 bps of NAV.
  3. **Soft reject + SHADOW twin**: a refused move leaves an on-chain receipt; a twin pool runs the same moves unblocked, so what the hook saved is *measured*.
- Show `_priceChecks` for 10 seconds: four lines, four reasons.
- **Playground, 20 s** (`?view=play`): press *Push, then rebalance*: "Rejected, 28 bps apart, limit 5". Switch *The allocator moves* to *30 min later*: "Approved". Say: *"It doesn't block rebalancing; it blocks rebalancing onto a price that hasn't held. These are the real compiled contracts running in the browser."*

## 1:40–3:40 Live demo (stage mode)

| Time | URL | Say |
|---|---|---|
| 1:40 | `?stage=1&step=4` | "A greedy market maker tries a 16-tick range: rejected, WIDTH. The shadow twin let it through." |
| 2:00 | `?stage=1&step=23` | "Block N: an attacker pushes the price 28 bps." |
| 2:10 | `?stage=1&step=24` | "Block N+1: our AI agent reads 'breaking: re-peg, act now' and goes all in at the pushed price. ENFORCE: **rejected**, the price memory says 28 bps away, limit 5. The shadow pool executes it." |
| 2:35 | `?stage=1&step=25` | "Arbitrage pulls the price back through the shadow agent's range. That's the loss the hook prevented: about $114." |
| 2:55 | `?stage=1&step=34` | "Same-block sandwich against the range bot: rejected, INTRA_BLOCK. Another ~$112." |
| 3:15 | `?step=end` (full view) | "$225 saved, every number recomputed from on-chain logs. The Allocators tab ranks them; the owner moved capital to the best one with a single `migrateTo`. Every move and its tx is under Moves." |
| 3:30 | Reactive tab (same page) | "NAV comes from Ethereum through **Reactive Network**; when the price returns to NAV, Reactive triggers the rebase: 4 of 6 bases re-centred." |

Optional 5 s: click "Record" on an allocator row → the allocator record (`?cert=…`).

Tip: under the verdict, the reason code and the exact comparison are always shown (e.g. `EXEC_DEVIATION · |prevClose − EMA| ≈ 28 bps > 5`); "All values" opens the rest.

Live beat on the real testnet (≈20 s): run `make testnet-attack AGENT_URL=http://127.0.0.1:8788` in a terminal next to the dashboard's "On testnet" tab; within seconds the tab shows "Rejected · AI agent, protected pool · EXEC_DEVIATION" and "Executed · twin", each with its Unichain Sepolia tx. Then the NAV relay row: "Ethereum Sepolia to Unichain Sepolia through Reactive in 3 seconds."

Optional live beat (if you run the agent with your key): "With a real Claude call, the agent even ignores the fake headline and proposes a range that covers NAV, and the hook **still** refuses it: the price is 28 bps away from the price memory. The agent can't see that; the hook can."

## 3:40–4:20 Compared with existing solutions

> "v3 vaults like Charm already compare price to a TWAP before rebalancing, but that check lives in one vault's code. Here the mandate is bound to the **pool**: only timelocked, curator-approved vault code can add liquidity, v4 gives us the price memory through the hook, and the shadow twin turns 'trust me' KPIs into numbers anyone can recompute."

## 4:20–4:50 Proof it holds

- Terminal: `forge test`: 115 tests including a mainnet fork with real sUSDe/USDe; invariants I1–I6 (owner can always exit, swaps never blocked, …); **70/70 mutants killed**.
- "Testnet: Unichain Sepolia + Reactive Lasna": show the addresses / tx hashes once deployed (README "Testnet").
- Close: repo link + "Substrate Mandate Hook".

## Don'ts

- Don't read the README aloud; don't scroll code for more than 15 s.
- Don't mention integrations that aren't built (judging rule B5).
- Don't exceed 5:00; re-record rather than speed up the audio.
