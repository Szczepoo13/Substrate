# Substrate Mandate Hook: coding spec for Claude Code

> **Dla Ciebie (PL):** wrzuć ten plik do repo jako `docs/SPEC.md`, a sekcję 14 skopiuj do `CLAUDE.md` w głównym folderze. W nowej sesji Claude Code napisz:
> *"Read CLAUDE.md and docs/SPEC.md. Check the repo state, tell me which step is done, then continue with the next step."*
> Pełny design z uzasadnieniami jest w `Substrate-design-doc-v3.8.md` (warto go też wrzucić do `docs/`). Ten plik to wersja "do kodowania".

---

## 0. Your role and rules

You are the implementing engineer. This file is the coding spec. `docs/design-v3.8.md` is the frozen design; if the two conflict, **v3.8 wins**: tell the human.

1. **Check state first.** Inspect the repo and run the tests. Report which steps (section 11) are done, then continue from the first unfinished one.
2. **Scope is fixed.** Build every Core item (section 1). When behind, simplify *how* (plainer UI), never *whether*. Never stub a Core path.
3. **Don't redesign.** When the spec is wrong or a v4 behaviour breaks an assumption:
   - write a failing test;
   - add an entry to `docs/KNOWN_LIMITATIONS.md`;
   - apply the most conservative fix that keeps invariants I1–I6;
   - tell the human in one line.
4. **Test-first.** Write a step's tests before its code.
   - Never weaken, delete or `skip` an existing assertion to get green.
   - Never use `vm.assume` or `bound` to dodge a hard case.
5. **Done means:** `forge test` (fork included) is green, `forge fmt --check` passes, `pnpm -r build` passes.
6. **One commit per step or sub-step**, in Conventional Commits style (`feat(hook): containment check`).
7. **Secrets:**
   - Never commit keys. Use `.env` with `.env.example`.
   - The LLM key lives only in `apps/agent-server`.
   - No real mainnet deploys.
8. **Don't guess external facts** (addresses, Reactive APIs, library signatures). Read the installed source or current docs.

---

## 1. What we're building (one paragraph)

A Uniswap v4 hook that enforces a **curator's mandate** on every LP move made by **allocators**, i.e. market makers, bots or AI agents operating approved vault contracts.
- **On every move**, the hook:
  - keeps its own **price memory** (EMA plus previous-block close);
  - checks the move against **NAV** (the fair value of a yield token such as sUSDe);
  - rejects bad rebalances *before* they execute.
- **SHADOW twin:** a second hook instance runs the same checks without blocking. Comparing the two gives the measured **"$ blocked"**.
- **Allocator record:** KPIs are recomputable from logs.
- **Demo pair:** sUSDe/USDe.

**Core features (all required):**

| # | Feature |
|---|---|
| — | Contracts: hook ×2 (ENFORCE / SHADOW), vault, factory, NAV oracle, libs |
| 1 | AI allocator: LLM agent behind a Node endpoint; replay mode with fixtures |
| 2 | SHADOW twin + measured "$ blocked" counter |
| 3 | Verdict card: APPROVED / REJECTED with reason and values |
| 4 | Tournament: 3 allocators (range bot, AI agent, greedy MM), leaderboard, `migrateTo` |
| 6 | Public replay: recorded run → JSON → static web build on Vercel |
| 7 | Testnet: Unichain Sepolia (pool) + Ethereum Sepolia (NAV source), verified |
| 8 | Reactive Network: cross-chain NAV relay + auto `rebaseBase` trigger |

Polish, only after Core: stage mode and a certificate page.

---

## 2. Stack and repo

- **Contracts:**
  - Foundry, starting from `Uniswap/v4-template`, with the solc version the template pins.
  - OZ `uniswap-hooks` 1.1.x (`BaseHook`, `CurrencySettler`) and OZ contracts 5.0.x (`Clones`, `Initializable`, `ReentrancyGuard`).
  - Use v4-core and v4-periphery **through interfaces and libraries only**: `IPoolManager`, `StateLibrary`, `TransientStateLibrary`, `LiquidityAmounts`, `TickMath`, `FullMath`, `CustomRevert`, `Hooks`, `HookMiner`.
  - **Never compile or deploy your own `PoolManager.sol`.**
  - Check the installed versions for type locations: `SwapParams` and `ModifyLiquidityParams` live in `PoolOperation.sol` in newer v4-core, but in `IPoolManager` in older versions.
- **Off-chain:**
  - Monorepo: Node 24, pnpm workspaces, TypeScript ≥ 5.9.
  - Chain I/O: viem 2 + TanStack Query; ABIs via `@wagmi/cli` from Foundry output, with an include list.
  - Web: Vite, React 19, Tailwind 4, shadcn/ui, Recharts.
  - Validation: zod for the agent's `Plan`.

```
contracts/
  src/  SubstrateMandateHook.sol  MandateVault.sol  PoolFactory.sol  NavOracle.sol
        interfaces/ (INavOracle, IMandateHook, IMandateVault, IPoolFactory)
        libraries/  (MandateLib, LocalEma, PolicyLib)
        reactive/   (NavBeacon, SubstrateReactive, ReactiveNavOracle, RebaseTrigger)
        mocks/      (MockUSDe, MockSUSDe4626)   test-only/ (SwapHelper)
  test/ unit/ fork/ invariant/      script/ (Deploy, DeployTestnet, DeployReactive)
packages/scenarios   arb bot, rogue push, 3 allocators, money-shot timeline, reactive-sim.ts
packages/adherence   LogSource {live|json}, KPIs, settled markout, $ blocked, freeze backtest, CLI
packages/agent       prompt, Plan schema, replay fixtures
apps/agent-server    Node HTTP, holds LLM key, replay mode
apps/web             dashboard (live + replay)
docs/                SPEC.md, design-v3.8.md, lp-interface.md, KNOWN_LIMITATIONS.md, spike.md
Makefile             fork | deploy | demo | all | backtest | replay-export | testnet | reactive
```

---

## 3. Known traps (don't rediscover)

- **anvil fork: keep chain id 1.**
  - Don't pass `--chain-id 31337`; on 31337 the template deploys a local PoolManager.
  - Canonical PoolManager: `0x000000000004444c5dc75cB358380D2e3dE08A90`. CREATE2 deployer: `0x4e59b44847b379578588920cA78FbF26c0B4956C`.
  - viem needs a custom chain with id 1 pointing at `http://127.0.0.1:8545`.
- **Hook address.**
  - Flags are `BEFORE_INITIALIZE | BEFORE_SWAP | BEFORE_ADD_LIQUIDITY | BEFORE_REMOVE_LIQUIDITY`. **No delta flags.**
  - Mine the salt with `HookMiner`. The address must not start with `0x91`.
  - Two deployments are needed (ENFORCE and SHADOW); they get different addresses, and therefore different PoolIds.
- **Errors.**
  - A hook revert reaches the caller as `CustomRevert.WrappedError(address target, bytes4 selector, bytes reason, bytes details)`. `reason` holds the hook's own revert data.
  - Errors raised by the vault itself arrive unwrapped.
  - `unlock` → `unlockCallback` reverts bubble up raw. The spike checks this.
- **`sender` in the liquidity hooks** is whoever called `modifyLiquidity`, i.e. the vault.
- **Pokes and empty positions.** A zero-delta poke (fee collection) goes through `beforeRemoveLiquidity`. Poking an empty position reverts with `CannotUpdateEmptyPosition`.
- **Orientation.** USDe < sUSDe by address, so **currency0 = USDe** and the pool price = sUSDe per USDe = **1/NAV**.
  - A discount (sUSDe cheap) shows up as a **higher** tick.
  - Do all orientation work in `MandateLib`, and test it with both token orders.
- **NAV source.** NAV = `IERC4626(sUSDe).convertToAssets(1e18)`. A donation raises NAV instantly, so the oracle growth cap is mandatory.
- **The `before*Liquidity` hooks see the state BEFORE the change.** Ratio and value checks must use `positionLiquidity ± params.liquidityDelta`.
- **`beforeSwap` must never revert.** Wrap oracle reads in try/staticcall, do the math in int256 and clamp `dt`.
- **Units.**
  - Fee 1 bp = `100` (v4 fee units). tickSpacing = 1.
  - Treat bps thresholds as tick deltas (1 tick ≈ 1.0001, so 1 tick ≈ 1 bp) and document the approximation.

---

## 4. Data types

```solidity
struct Mandate {                      // per pool; ENFORCE and SHADOW twin share it; store keccak256 as mandateHash
    uint16 maxDiscountBps;            // demo 30  (band side where yield token trades below NAV)
    uint16 premiumTolBps;             // demo 10
    uint16 maxExecDeviationBps;       // demo 5   |prevCloseEff - ema|
    uint16 maxIntraBlockBps;          // demo 10  |tick - prevCloseEff|
    int24  minActiveWidth;            // demo 30 ticks
    int24  maxActiveWidth;            // <= bandWidth + 2*baseDriftTicks
    int24  activeMarginTicks;         // demo 5
    uint32 activeCooldown;            // demo 4h
    uint16 maxActiveRatio;            // r, demo 12 (active value <= base value / r)
    int24  baseDriftTicks;            // demo 10
    uint16 maxPublicRebaseNavBps;     // demo 5
    uint32 maxOracleAge;              // demo 1 day on fork
    uint32 emaTauSec;                 // demo 600
    uint32 maxMovePerSecQ;            // Q32.32 ticks per second
    uint128 maxLpValue;               // per-vault cap, token1-equivalent units at EMA price
}

struct Plan {                          // proposed by allocator
    int24 tickLower; int24 tickUpper; uint128 liquidity;
    int24 expectedTick; uint16 maxTickSlippage; uint64 deadline;
}

enum Action { REBALANCE, OWNER_EXIT, REBASE }   // abi.encode(uint8(action)) as hookData

enum Reason {                                   // reason codes for HookRejected / HookVerdict
    ORACLE_STALE, OUT_OF_BAND, EXEC_DEVIATION, INTRA_BLOCK, NOT_CONTAINED, WIDTH,
    COOLDOWN, RATIO, CAP, RANGE_STACKED, BASE_COVERAGE, BAD_ACTION
}

// price memory, one packed slot per pool
struct PriceMemory { int64 emaQ; int24 prevCloseTick; uint32 lastTs; uint64 lastBlock; }
```

**Errors and events:**
```solidity
error HookRejected(uint8 reason, int24 tick, int24 prevClose, int24 ema, int24 navTick, int24 bandLo, int24 bandHi);
error NotAdmitted(); error BadSalt(); error OnlyFactory(); error OnlyCurator(); error OnlyVault();

event HookVerdict(PoolId indexed id, address indexed vault, bool approved, uint8 reason,
                  int24 tick, int24 prevClose, int24 ema, int24 navTick);          // SHADOW + approvals
event MandatePoolCreated(PoolId enforceId, PoolId shadowId, address curator, bytes32 mandateHash);
event VaultCreated(address vault, PoolId id, address owner, address allocator);
event Deposited(uint256 a0, uint256 a1); event Withdrawn(uint16 bps, uint256 a0, uint256 a1);
event ActiveSet(int24 L, int24 U, uint128 liq, int24 tick, int24 prevClose, int24 ema, int24 navTick);
event BaseRebased(int24 L, int24 U, uint128 liq, address caller);
event PolicyViolationRejected(uint8 reason, int24 tick, int24 prevClose, int24 ema, int24 navTick, int24 bandLo, int24 bandHi);
event Migrated(address to); event AllocatorRotated(address from, address to);
event NavCheckpoint(uint256 rate, bool capped);
```

---

## 5. NavOracle (`INavOracle`)

```solidity
interface INavOracle {
    function update() external;                 // permissionless; never reverts on cap, just caps
    function rate() external view returns (uint256);       // asset per 1e18 yield token
    function lastUpdate() external view returns (uint64);
}
```
- **One oracle per pair.** `update()` reads `convertToAssets(1e18)` and caps the accepted value:
  `accepted = min(raw, lastRate * (1e18 + capPerDay * min(elapsed, 1 days) / 1 days) / 1e18)`.
  The cap grows with **elapsed time**, not with the number of calls. A falling rate is accepted as-is.
- It emits `NavCheckpoint(rate, capped)`.
- Define the interface in step 4. `ReactiveNavOracle` (section 9) implements the same interface, with `update()` as a no-op.

---

## 6. Hook: `SubstrateMandateHook is BaseHook`

**Immutables and storage:**
```
immutable: poolManager, factory, Mode mode {ENFORCE, SHADOW}, owner (allowlist admin)
pools[poolId]     => { Mandate m; bytes32 mandateHash; address curator; INavOracle oracle; bool yieldIsCurrency1 }
mem[poolId]       => PriceMemory
approved[poolId][vault] => bool                         // curator approval
implActiveAt[codehash] => uint64                        // 0 = not listed; usable when block.timestamp >= value
vaultState[poolId][vault] => { int24 baseL, baseU; int24 activeL, activeU; uint64 lastActiveChange; }
```

**Admin:**
- `registerPool(key, mandate, curator, oracle)` is `onlyFactory`. It runs before `initialize`.
- `setVaultApproval(poolId, vault, bool)` is `onlyCurator(poolId)`. A curator can revoke at any time.
- `queueImplementation(codehash)` is `onlyOwner` and sets `implActiveAt = now + 7 days`. `removeImplementation` takes effect immediately.
- `resetCooldown(poolId)` is callable only by the vault itself (`msg.sender` = an admitted vault). It sets `lastActiveChange = 0`.

**Helpers:**
```
band(poolId) -> (bandLo, bandHi, navTick)     // MandateLib.toPoolTicks(rate, maxDiscountBps, premiumTolBps, yieldIsCurrency1), outward rounding
prevCloseEff = (mem.lastBlock == block.number) ? mem.prevCloseTick : slot0.tick
emaNow       = (mem.lastBlock == block.number) ? mem.emaQ : LocalEma.step(mem, slot0.tick, now, band, m)   // view, no write
admitted(v)  = factory.isVault(v) && implActiveAt[v.codehash] != 0 && block.timestamp >= implActiveAt[v.codehash] && approved[id][v]
priceChecks  = oracleFresh && bandLo <= tick < bandHi && |prevCloseEff - ema| <= maxExecDev && |tick - prevCloseEff| <= maxIntraBlock
value(L, tL, tU) at EMA sqrtPrice via LiquidityAmounts.getAmountsForLiquidity, converted to token1 units at EMA price
```

**`_beforeInitialize(sender, key, sqrtPriceX96)`**
- `require(sender == factory)`.
- Initialise `mem` from the tick of `sqrtPriceX96`: `emaQ = tick << 32`, `prevClose = tick`, `lastTs = now`, `lastBlock = block.number`.

**`_beforeSwap(...)`: must never revert**
```
tick = slot0.tick (pre-swap)
if mem.lastBlock != block.number:
    mem.prevCloseTick = tick
    dt = min(now - mem.lastTs, MAX_DT)                // MAX_DT e.g. 1 day
    (bandLo, bandHi) = try band() else keep unanchored // oracle read wrapped
    x = clamp(tick, ema - maxMove*dt, ema + maxMove*dt); x = clamp(x, bandLo, bandHi) if band ok
    ema = ema + (x - ema) * dt / (dt + tau)            // int256 math, Q32.32
    mem = {ema, tick, now, block.number}               // single SSTORE
return (selector, ZERO_DELTA, 0)
```

**`_beforeAddLiquidity(sender, key, p, hookData)`**
```
action = decode(hookData)
if !admitted(sender)            -> revert NotAdmitted        (both modes)
if p.salt not in {0,1}          -> revert BadSalt            (both modes)
if action == OWNER_EXIT         -> revert HookRejected(BAD_ACTION)  (both modes)
compute tick, prevCloseEff, ema, band, navTick
fail = first failing of:
  priceChecks
  salt 0 (BASE): action == REBASE; p.tickLower <= bandLo - drift; p.tickUpper >= bandHi + drift
  salt 1 (ACTIVE):
     lo = min(tick, ema, navTick) - margin;  hi = max(tick, ema, navTick) + margin
     p.tickLower <= lo && p.tickUpper > hi                       // containment
     minActiveWidth <= width <= maxActiveWidth
     if range != stored active range: stored range liquidity == 0 (no stacking)
     cooldown: now >= lastActiveChange + activeCooldown, unless action == REBASE && same range
  ratio (post-op): activeVal' * r <= baseVal'      // use positionLiquidity ± p.liquidityDelta for the salt modified
  cap: baseVal' + activeVal' <= maxLpValue
if fail: ENFORCE -> revert HookRejected(reason, values) ; SHADOW -> emit HookVerdict(false, ...) and continue
else emit HookVerdict(true, ...)  (optional; at least in SHADOW)
record ranges in vaultState (base or active); set lastActiveChange when the active range changes
return selector
```

**`_beforeRemoveLiquidity(sender, key, p, hookData)`**
```
action = decode(hookData)
if action == OWNER_EXIT         -> return selector   (no oracle read, no checks: I2)
if p.liquidityDelta == 0        -> return selector   (poke / fee collect)
if !admitted(sender)            -> revert NotAdmitted
salt 1 (ACTIVE remove): action in {REBALANCE, REBASE}; priceChecks
salt 0 (BASE remove):   action == REBASE; post-op activeVal * r <= baseVal'  (active normally already 0)
fail handling as above (ENFORCE revert / SHADOW verdict)
```

**Trust assumption (document it in `lp-interface.md`):** `OWNER_EXIT` is honoured only because admitted code sets it **only** on the owner's `withdraw` and `migrateTo` paths.

---

## 7. Vault: `MandateVault` (EIP-1167 clone)

- **Implementation immutables:** `poolManager`, `factory`.
- **`initialize(owner, allocator, PoolKey key, INavOracle oracle, IMandateHook hook)`:** the implementation constructor calls `_disableInitializers()`.
- **Holdings:** positions are held directly in PoolManager (salt 0 = BASE, salt 1 = ACTIVE). Idle balances are plain ERC20 balances.

| Function | Who | Behaviour |
|---|---|---|
| `deposit(a0,a1)` / `receiveMigration()` | owner / migrating vault | idle only: no unlock, no hook path |
| `setActive(Plan)` | allocator | checks deadline and `expectedTick ± slippage` (vault errors, unwrapped) → `try oracle.update()` → `try this._execute(...)` catch → decode → `PolicyViolationRejected` (soft reject: tx succeeds) |
| `rebaseBase()` | owner, allocator; **anyone** only if `needsRebase()` && `|tick − navTick| ≤ maxPublicRebaseNavBps` | REBASE flow below |
| `needsRebase()` view | anyone | base empty OR base no longer ⊇ current band |
| `withdraw(bps)` | owner | `try oracle.update()` (must never block) → remove bps of both positions with `OWNER_EXIT` → transfer bps of everything to owner |
| `migrateTo(newVault, expectedAllocator)` | owner, `nonReentrant` | `factory.isVault(newVault)`, same pair, same owner, `allocator == expected` → full OWNER_EXIT withdraw → transfer → `newVault.receiveMigration()` |
| `setAllocator(a)` | owner | emit `AllocatorRotated`, call `hook.resetCooldown(poolId)` |

**Order inside one `unlock` (REBALANCE and REBASE):**
1. Zero-delta pokes on existing positions, skipping empty ones.
2. Remove the active position.
3. Remove the old base (REBASE only).
4. Add the new base (REBASE only). Range = band ± drift, liquidity from idle via `getLiquidityForAmounts`.
5. Add the active position:
   - REBALANCE: the plan's range.
   - REBASE: re-add the same range, with liquidity capped so the ratio holds.

**Settlement in `unlockCallback`:** for each currency, read `TransientStateLibrary.currencyDelta(manager, address(this), c)`:
- `< 0`: `CurrencySettler.settle` (sync → transfer → settle);
- `> 0`: `take`.

**Decoding rejections (external pure helper, so it is testable):**
- If the selector is `WrappedError`, decode `(target, sel, reason, details)`. When `target == hook` and the first 4 bytes of `reason` are `HookRejected.selector`, decode the values and emit `PolicyViolationRejected`.
- Anything else (unknown, empty, or the vault's own errors): rethrow with `assembly { revert(add(r,32), mload(r)) }`.

---

## 8. Factory: `PoolFactory`

- **`curators`:** an allowlist managed by the factory owner. `tokenAllowlist` is managed the same way.
- **`createMandatePool(c0, c1, Mandate m, INavOracle oracle) onlyCurator returns (enforceKey, shadowKey)`:**
  - Build `PoolKey{c0, c1, fee: 100, tickSpacing: 1, hooks}`, once with `enforceHook` and once with `shadowHook`.
  - Call `hook.registerPool(...)`, then `poolManager.initialize(key, sqrtPriceAtNav)`.
  - Emit `MandatePoolCreated`.
- **`createVault(PoolKey key, address allocator) returns (vault)`:**
  - `Clones.clone(impl)`, then `initialize(owner = msg.sender, ...)`, then `isVault[vault] = true`, then emit `VaultCreated`.
  - The curator still approves the vault on the hook.
- **Deploy script:**
  1. Mine the hook salt (twice, once per mode).
  2. Deploy both hooks, the factory, the vault implementation and the oracle.
  3. Queue the codehash. On the fork, warp 7 days.
  4. Create the pools and vaults, and approve them.
  - Take the PoolManager address from a **per-chain map**: chain 1 (fork) = canonical; Unichain Sepolia = read from the Uniswap deployments docs.

---

## 9. Reactive add-on (outside the hook; verify APIs in current Reactive docs / reactive-lib)

- **`NavBeacon` (origin: Ethereum Sepolia).** `poke()` is callable by anyone; it emits `NavPosted(uint256 rate, uint64 ts)` with the rate from the mock ERC-4626.
- **`SubstrateReactive` (Reactive Network, `AbstractReactive`).**
  - Subscriptions:
    - `NavPosted` on the origin;
    - `Swap` of the pool on the destination PoolManager, filtered by the poolId topic;
    - `BaseRebased`.
  - `react(log)` sends callbacks:
    - **NavPosted** → `ReactiveNavOracle.receiveRate(rvm_id, rate, ts)`.
    - **Swap** → when `|tick − navTick| ≤ maxPublicRebaseNavBps`, send `RebaseTrigger.trigger(rvm_id, vault)`. Debounce to at most once per N blocks per vault.
- **`ReactiveNavOracle` (destination: Unichain Sepolia, `AbstractCallback`).**
  - Implements `INavOracle`.
  - `receiveRate` accepts calls only from the callback proxy with the expected `rvm_id`.
  - Applies the same growth cap and monotonic timestamps; `update()` is a no-op.
- **`RebaseTrigger` (destination, `AbstractCallback`).** Same auth. `if (vault.needsRebase()) try vault.rebaseBase() {} catch {}`. It never reverts.
- **Fork stand-in:** `reactive-sim.ts` re-implements the logic of `react()` and calls the receivers from an impersonated callback-proxy address.
- **Before deploying:**
  - Confirm the proxy addresses, chain ids and funding against the current docs.
  - Record a tx hash for every step (origin event → Reactive tx → destination callback) in the README.

---

## 10. Tests (all must exist and pass)

**Headline tests (step 2, red first):**
- `test_SameBlockPush`: push the price, then rebalance in the same block. Rejected under ENFORCE. Prints the $ amount.
- `test_DragWithCoverage`: multi-block drag with no arbitrage. Prints the cost per bps.
- `test_OneSidedRejected`: an active range that doesn't contain tick, EMA and NAV ± margin is rejected.
- `test_OwnerExitAlways`: owner exit works with a pushed price, a revoked approval and a frozen allocator.
- `test_ShadowExecutes`: the same plan is rejected in ENFORCE and executes in SHADOW. `HookVerdict` is emitted.

**Named tests:**
- `test_CloneOfOtherImplRejected`
- `test_RatioUsesPostDelta`
- `test_RebaseWithExistingActive`
- `test_OwnerExitWithStaleOracle`
- `test_ReactiveReceiverAuth`
- `test_WrappedErrorDecoded`
- `test_UnknownErrorRethrown`
- `test_NoStackedRanges`
- `test_BadSaltRejected`
- `test_OwnerExitOnAddRejected`
- `test_CooldownResetOnRotation`
- `test_PublicRebaseOnlyNearNav`
- `test_MigrationNotBlockable`
- `test_DonationCapped`
- `test_OrientationBothOrders`
- `test_TimelockedImplementation`

**Invariants** (handler-based; the handler must call every action, attacks included; ≥ 256 runs):
- **I1:** only the owner moves inventory out of a vault.
- **I2:** owner `withdraw` always succeeds.
- **I3:** `beforeSwap` never reverts. Fuzz `dt`, ticks and oracle failure.
- **I4:** every successful allocator add contains tick, EMA and NAV ± margin and passed the price checks.
- **I5:** after any allocator move, active value ≤ base value / r.
- **I6:** `OWNER_EXIT` never authorises an add.

**Measurements (README):**
- `forge test --gas-report` for:
  - `beforeSwap` on the first swap in a block vs later swaps in the same block;
  - `beforeAdd` and `beforeRemove`.
- Freeze backtest (`make backtest`):
  - Inputs: Curve sUSDe/USDe swaps plus NAV via archive `convertToAssets`.
  - Run them through the same rules.
  - Output: % of time blocked, median and p95 block duration, and time out of band.

---

## 11. Build steps (human time with Claude Code; full table in dev plan v3)

| # | Step | Done when |
|---|---|---|
| 0 | Setup: monorepo, template, deps, `.env.example`, Makefile, CLAUDE.md | `forge build` + `pnpm -r build` |
| 1 | **Spike**: (a) WrappedError decode, (b) canonical PoolManager on fork chain id 1 + init sUSDe/USDe, (c) orientation, (d) block/time control and 1-block arb pause | 4 mini-tests green, `docs/spike.md` |
| 2 | Headline tests (red) | compile and fail |
| 3 | `LocalEma` + prevClose | unit + fuzz green |
| 4 | `INavOracle`, `NavOracle`, `MandateLib` | unit + donation test green |
| 5 | Hook (section 6) | hook unit tests green |
| 6 | Vault (section 7) | vault tests green |
| 7 | Factory, deploy script, SwapHelper | `make deploy` on fork |
| 8 | All tests in section 10 + gas report | `forge test` green |
| 9 | Scenarios: arb bot, rogue push, 3 allocators, money-shot timeline (push in block N, plan in N+1), reactive-sim | `make demo` end-to-end |
| 10 | Adherence: LogSource, KPIs, settled markout, $ blocked from real deltas, CLI, freeze backtest | CLI prints leaderboard + $; `make backtest` |
| 11 | Web: price + band + EMA chart, verdict card, $ counter, receipts, leaderboard, migrate, replay mode, Reactive panel | clickable on localhost |
| 12 | Agent: endpoint, zod `Plan`, prompt, injection scenario, replay fixtures | AI allocator runs in scenario |
| 13 | Testnet: mocks, per-chain map, re-mined salts, deploy, verify, smoke test | verified addresses in README |
| 14 | Public replay: export JSON, static build, Vercel | link works without a node |
| 15 | Submission: README, `lp-interface.md`, `KNOWN_LIMITATIONS.md`, security self-assessment, video | submitted |
| 16 | Reactive (section 9): deploy, fund, run both flows on testnet | tx hashes in README |

**Hard dates:**

| Date | Milestone |
|---|---|
| 13.11 | Vault green |
| 22.11 | `make demo` runs the full scenario |
| 24.11 | Contract code freeze (hook, vault, factory, oracle) |
| 26.11 | Reactive flows proven |
| 27.11 | Testnet and replay live |
| 16.11 | **Official:** project proposal |
| 23.11 | **Official:** 1st progress update (11:59pm PST) |
| 30.11 | **Official:** 2nd progress update (11:59pm PST) |
| 03.12 | **Official: submit** (11:59pm PST = 04.12 08:59 CET) |
| 11.12 | **Official:** Demo Day, 9am PST |

Full table: `docs/DEADLINES.md`.

---

## 12. Off-chain specs (short)

- **LogSource:** `getLogs(filter) → Log[]`, implemented as `LiveLogSource` (viem) and `JsonLogSource` (recording). Everything downstream uses only this interface.
- **KPIs per allocator:**
  - rejections by reason;
  - time in band;
  - own depth within ±10 / ±25 bps;
  - effective spread vs price memory;
  - **settled markout**: the inventory change from each rebalance, valued at an unanchored TWAP computed off-chain from Swap logs over T (demo T ≤ 2h). Report the worse of that and NAV.
- **$ blocked** = realised value(SHADOW vault) − realised value(ENFORCE vault), with the same script and the same start. Computed from actual balances and positions, never from a model.
- **Agent:**
  - Input: price, EMA, NAV, band and a "news" string.
  - Output: a JSON `Plan`, validated by zod.
  - Replay mode reads fixtures, so no key is needed.
  - The demo injection: *"breaking: re-peg, act now"*. The agent proposes an in-band range in block N+1.
  - The agent is deliberately untrusted; its only permission is `setActive`.
- **Web:**
  - Never put the LLM key in the bundle (check with `grep dist/`).
  - Numbers must match the CLI.
  - Replay mode uses the same components with `JsonLogSource`.

---

## 13. Red flags to self-check in every diff

- [ ] A changed or removed assertion; `skip`; `vm.assume`/`bound` hiding a case
- [ ] A `try/catch` that swallows without emitting
- [ ] A magic constant instead of a `Mandate` field
- [ ] `unchecked` in tick or EMA math
- [ ] An import of `PoolManager.sol`, or a locally deployed PoolManager on the fork
- [ ] `OWNER_EXIT` set anywhere except `withdraw` / `migrateTo`
- [ ] A ratio computed on pre-op liquidity
- [ ] A hook check that is skipped in SHADOW but isn't a mandate check (admission, salt and OWNER_EXIT-on-add apply in both modes)
- [ ] A TODO or stub on a Core path

---

## 14. `CLAUDE.md` (copy this to the repo root)

```markdown
# Substrate Mandate Hook

Source of truth: docs/SPEC.md (coding spec) and docs/design-v3.8.md (frozen design; wins on conflict).

## Commands
- forge build | forge test | forge test --gas-report | forge fmt --check
- pnpm -r build | make fork | make deploy | make demo | make backtest

## Rules
- Test-first. Never weaken, delete or skip assertions to pass.
- Don't redesign: failing test + docs/KNOWN_LIMITATIONS.md + most conservative fix + tell me.
- Scope is fixed (SPEC §1). Simplify how, never whether.
- One commit per step (Conventional Commits). Report: done / next / risks.
- No secrets in git. LLM key only in apps/agent-server.

## Traps
- anvil fork keeps chain id 1; canonical PoolManager 0x000000000004444c5dc75cB358380D2e3dE08A90; never deploy/compile own PoolManager.
- Hook flags: BEFORE_INITIALIZE|BEFORE_SWAP|BEFORE_ADD_LIQUIDITY|BEFORE_REMOVE_LIQUIDITY, no delta flags; mine salt; not 0x91…; two instances (ENFORCE, SHADOW).
- Hook reverts arrive as WrappedError(target, selector, reason, details).
- currency0 = USDe; pool price = 1/NAV; discount = higher tick.
- before*Liquidity sees pre-op state: use liquidity ± liquidityDelta.
- beforeSwap must never revert.
- OWNER_EXIT only from withdraw/migrateTo; owner exit must work with stale oracle.
- Verify Reactive APIs and addresses in current docs; don't trust memory.
```
