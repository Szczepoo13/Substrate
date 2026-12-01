# Demo video: the script (4:30, your own voice)

Judges stop at 5:00, and an AI voice disqualifies the video and Demo Day. Target **4:30**. Everything is recorded in the browser on **substrate.sgurgul.dev**, with your camera in a small bubble in a corner (Loom does this by default). Each section says what to **say** (read it, in your own words if that's easier) and what to **do** on screen.

## Before you record

- Browser at 1440 px or wider, zoom 110 to 125%, bookmarks bar hidden, notifications off.
- Open these tabs in this order, so the contracts are already loaded when you need them:
  1. `https://substrate.sgurgul.dev/?nosplash=1` (Overview)
  2. `https://substrate.sgurgul.dev/?view=play&nosplash=1` (Playground; wait for "loaded and ready")
  3. `https://substrate.sgurgul.dev/?view=evidence&nosplash=1`
  4. `https://substrate.sgurgul.dev/?view=live&nosplash=1`
  5. `https://github.com/Szczepoo13/Substrate`
- In the Playground tab, leave the answers at **Hard / Next block / Careful**. Scroll once to "Now write the rules" and back up, so the history data is loaded.
- Rehearse twice with a stopwatch. If a take runs long, cut words, don't talk faster.

## The script

### 0:00 to 0:20 · The hook (tab 1, Overview, top)

**Say:** "Hi, I'm Szczepan. Substrate is a Uniswap v4 hook that lets a token issuer set rules for whoever manages its pool's liquidity. On Unichain Sepolia we pushed a pool's price, and seconds later a real Claude agent tried to rebalance onto it. The pool said no, on chain. A twin pool without the hook executed it."

**Do:** Point at the red "Refused" card, then the grey "Executed" card next to it.

### 0:20 to 1:00 · The problem, and who has it (scroll to "The problem")

**Say:** "A yield stablecoin, a liquid staking token or a tokenized fund hands its pool liquidity to a market maker, a vault or, more and more, an AI agent. Today the pool accepts any rebalance they make. The attacker pushes the price with a flash loan, the vault adds liquidity at the fake price, the price comes back, and the attacker keeps the difference. Gamma lost three point four million dollars in an attack built on this move, in January 2024. An Arrakis vault was hit the same way this August. In lending, curators set the rules for the capital in Morpho vaults. Nobody curates the LP rebalance."

**Do:** Scroll to "The problem". Point at $3.4M, then run the cursor down the three steps on the right.

### 1:00 to 1:35 · How it works (scroll to "How it works")

**Say:** "Substrate puts the issuer's rules, the mandate, inside the pool. The hook asks three things of every liquidity move. Has the price held? The hook remembers where the price has been trading. v4 has no built-in oracle, and only a hook sees every swap. Is it near fair value? For a yield token, fair value is on chain. And does the move fit the mandate? If yes, it executes. If not, it's refused, with a receipt on chain. Swaps are never blocked, and the owner can always withdraw."

**Do:** Scroll to "How it works". Point at the three questions, then at "Executed" and "Refused".

### 1:35 to 2:15 · Try to fool it (tab 2, Playground)

**Say:** "These are the real compiled contracts, Uniswap's PoolManager and the hook, running in the browser. I'm the attacker. I push the price 28 basis points, and the manager rebalances in the next block."

**Do:** Press **Rebalance**. Wait for "Refused".

**Say:** "Refused. The price is 28 bps from its memory, and the limit is 5. ICHI's one percent TWAP check would have let this through. Now the same push, held for 30 minutes."

**Do:** Under question 2 pick **30 min later**, press **Rebalance**, wait for "Executed".

**Say:** "Executed. It doesn't block rebalancing. It blocks rebalancing onto a price that hasn't held."

### 2:15 to 2:45 · The curator's view (scroll to "Now write the rules")

**Say:** "This is the issuer's side. Set the rules, and the page replays real history through them."

**Do:** Drag **all four sliders** to the right end. The top number turns red: **0 of 32**. (Three are not enough: even with a 20% band, the "calm inside the block" rule alone still refuses Gamma's attack, because the price jumped over 20% inside one block.)

**Say:** "Loosen everything, and Gamma's attack gets through. With sensible rules,"

**Do:** Click **The demo's rules**.

**Say:** "all 32 attack deposits are refused, and the price rules hold back zero of 292 real moves by the busiest managers of Uniswap's wstETH pool."

### 2:45 to 3:20 · The proof (tab 3, Evidence)

**Say:** "Every study here is measured, with its source and the command to rerun it."

**Do:** Open one card's "How it was measured" for a second, close it, then scroll to "How much an attacker takes". It opens on $100M and 11%.

**Say:** "What's a push like Gamma's worth? On the contracts, one 11 percent push takes three hundred and ten thousand dollars from a 100 million dollar vault. With the hook it's refused, and the attacker loses money."

### 3:20 to 3:50 · Live, with Reactive Network (tab 4, Live)

**Say:** "It's live on Unichain Sepolia. Reactive Network carries the fair value from Ethereum Sepolia in seconds and re-centres the vaults when the price comes back, with no keeper bot. Every step is a transaction you can open. An MCP server lets any agent check a move before signing."

**Do:** Point at "Refused on chain", then scroll down the "Reactive Network, live" table.

### 3:50 to 4:15 · Why a hook, and who it's for (tab 1, Overview, "How to use it")

**Say:** "Vault-level checks protect only their own vaults. Here the rule belongs to the pool, for every operator the issuer admits, and a twin measures what it saved. The first swap in each block pays about a hundredth of a cent more on Unichain."

**Do:** Scroll to "How to use it", point at "For token issuers", then "For market makers and AI agents".

### 4:15 to 4:30 · Close (tab 5, GitHub)

**Say:** "158 tests, invariants, and 91 of 91 planted bugs caught. It's all open, at substrate dot sgurgul dot dev and on GitHub. The algorithm decides what to do. The hook decides whether it's allowed. Thank you."

**Do:** Show the banner, scroll to the "At a glance" table and the Tests row. Stop recording.

## If you are short on time

Shorten the Live section to its first two sentences first. Keep "Why a hook": originality is 30% of the score.

## Don't

- Don't read the README aloud, and don't show code for more than a few seconds.
- Don't claim what isn't built: no mainnet deploy, and Chainlink is tested on a fork, not on the testnet.
- Don't speed up the audio to fit. Re-record instead.
