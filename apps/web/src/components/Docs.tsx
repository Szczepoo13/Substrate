import { useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import { DEMO_MANDATE } from "@/lib/constants";
import { chainName, explorerAddress, shortAddr, sourcifyUrl } from "@/lib/format";
import { contractRows, Ext, useTestnetFiles } from "./OnTestnet";
import { Term } from "./Term";

const REPO = "https://github.com/Szczepoo13/Substrate";
const th = "pb-2 pr-4 text-left text-xs font-normal text-muted";
const td = "border-t border-border py-2.5 pr-4 align-top";

export function CopyAddress({ address }: { address: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      onClick={() => {
        navigator.clipboard?.writeText(address).then(
          () => {
            setDone(true);
            setTimeout(() => setDone(false), 1200);
          },
          () => {},
        );
      }}
      title={`Copy ${address}`}
      aria-label={`Copy address ${address}`}
      className="inline-flex items-center gap-1.5 whitespace-nowrap font-mono text-xs text-fg transition-colors duration-150 hover:text-muted"
    >
      {shortAddr(address)}
      {done ? <Check size={12} className="text-ok" /> : <Copy size={12} className="text-muted" />}
    </button>
  );
}

function Section({ id, title, lede, children }: { id: string; title: string; lede?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} aria-label={title} className="scroll-mt-6">
      <h2 className="font-display text-2xl font-semibold">{title}</h2>
      {lede && <p className="mt-1 max-w-3xl text-[15px] leading-relaxed text-muted">{lede}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Code({ children }: { children: string }) {
  // wrapped, not scrolled: a long call stays readable in full
  return <pre className="whitespace-pre-wrap rounded-2xl bg-card-2 p-4 font-mono text-xs leading-relaxed [overflow-wrap:anywhere]">{children}</pre>;
}

const TOC: [string, string][] = [
  ["addresses", "Addresses"],
  ["create", "Create a mandate pool"],
  ["mandate", "The mandate"],
  ["reference", "Reference prices"],
  ["agents", "For allocators and agents"],
  ["verify", "Check it yourself"],
];

const MANDATE_ROWS: [string, string, string][] = [
  ["maxDiscountBps / premiumTolBps", `${DEMO_MANDATE.maxDiscountBps} / ${DEMO_MANDATE.premiumTolBps} bps`, "The band: how far under / over fair value the pool may trade while liquidity moves."],
  ["maxExecDeviationBps", `${DEMO_MANDATE.maxExecDeviationBps} bps`, "How far the last block's close may be from the price memory: a price pushed a moment ago fails this."],
  ["maxIntraBlockBps", `${DEMO_MANDATE.maxIntraBlockBps} bps`, "How far the price may move inside the block of the move: a sandwich fails this."],
  ["emaTauSec", `${DEMO_MANDATE.emaTauSec} s`, "How fast the price memory follows the price (a 10-minute average of block closes)."],
  ["minActiveWidth / maxActiveWidth", `${DEMO_MANDATE.minActiveWidth}–${DEMO_MANDATE.maxActiveWidth} ticks`, "How narrow and how wide the allocator's range may be."],
  ["activeMarginTicks", `${DEMO_MANDATE.activeMarginTicks} ticks`, "The range must cover price, memory and fair value with this margin."],
  ["maxActiveRatio", `1/${DEMO_MANDATE.maxActiveRatio} of the base`, "How large the allocator's range may be next to the vault's wide safety position (the base)."],
  ["activeCooldown", `${DEMO_MANDATE.activeCooldownSec / 3600} h`, "Time between two range changes."],
  ["baseDriftTicks", `${DEMO_MANDATE.baseDriftTicks} ticks`, "How far the band may drift before the base must be re-centred (Reactive does it)."],
  ["maxOracleAge", `${DEMO_MANDATE.maxOracleAgeSec / 3600} h`, "After this without a fair-value update, allocator moves are refused (exits never are)."],
];

/** How to use the hook: where it is, how to create a mandate pool, what the mandate says, how agents ask first. */
export function Docs() {
  const files = useTestnetFiles();
  const rows = files.data ? contractRows(files.data) : [];
  const hook = rows[0];

  return (
    <div className="pb-8">
      <div className="mt-6 max-w-3xl">
        <h1 className="font-display text-4xl font-semibold leading-[1.05] sm:text-5xl">Use the hook</h1>
        <p className="mt-4 text-[16px] leading-relaxed text-muted">
          Substrate is a Uniswap v4 hook plus the vaults it admits. A curator (the token issuer) creates a pool with a <Term k="mandate">mandate</Term>; vaults
          hold the liquidity; an <Term k="allocator">allocator</Term> moves it within the mandate; the owner can always exit. Live on Unichain Sepolia; source and
          tests in{" "}
          <a href={REPO} target="_blank" rel="noreferrer" className="font-medium text-fg underline decoration-border underline-offset-4 hover:decoration-fg">
            the repository
          </a>
          .
        </p>
        <nav aria-label="On this page" className="mt-5 flex flex-wrap gap-2">
          {TOC.map(([id, label]) => (
            <a key={id} href={`#${id}`} className="rounded-full border border-border px-3 py-1 text-sm transition-colors duration-150 hover:border-fg">
              {label}
            </a>
          ))}
        </nav>
      </div>

      <div className="mt-12 space-y-14">
        <Section
          id="addresses"
          title="Addresses"
          lede={
            hook ? (
              <>
                The hook on the protected pool is <CopyAddress address={hook.address} /> on {chainName(hook.chain)}. Every contract is source-verified on Sourcify.
              </>
            ) : (
              "Loading the deployment…"
            )
          }
        >
          {rows.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-sm">
                <thead>
                  <tr>
                    <th className={th}>Contract</th>
                    <th className={th}>What it does</th>
                    <th className={th}>Chain</th>
                    <th className={th}>Address</th>
                    <th className={`${th} text-right`}>Links</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.address}>
                      <td className={`${td} font-medium`}>{r.name}</td>
                      <td className={`${td} text-muted`}>{r.role}</td>
                      <td className={`${td} whitespace-nowrap text-muted`}>{chainName(r.chain)}</td>
                      <td className={td}>
                        <CopyAddress address={r.address} />
                      </td>
                      <td className={`${td} whitespace-nowrap pr-0 text-right text-xs text-muted`}>
                        <span className="inline-flex gap-3">
                          <Ext href={explorerAddress(r.chain, r.address)}>explorer</Ext>
                          <Ext href={sourcifyUrl(r.chain, r.address)}>source</Ext>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        <Section id="create" title="Create a mandate pool" lede="Five calls. Each step's function is in the contracts named; the demo scripts in contracts/script do exactly this.">
          <ol className="space-y-5">
            {[
              [
                "Pick the reference price (fair value)",
                "An ERC-4626 token's own rate, a relay of it from another chain, or a RedStone / Chainlink push feed (see Reference prices).",
                "NavOracle oracle = new NavOracle(IERC4626(yieldToken), 1e15); // + at most 0.1% a day",
              ],
              [
                "Create the pool and its twin (as an allowlisted curator)",
                "One protected pool and one unprotected twin for the pair, both registered with the mandate.",
                "(PoolKey protectedKey, PoolKey twinKey) = factory.createMandatePool(assetToken, yieldToken, mandate, oracle);",
              ],
              [
                "Create a vault and admit it",
                "Each liquidity owner gets a vault; only factory vaults whose code passed a 7-day timelock and that the curator approves can provide liquidity.",
                "address vault = factory.createVault(protectedKey, allocator);\nhook.setVaultApproval(protectedKey.toId(), vault, true); // the curator",
              ],
              [
                "Deposit and place the base",
                "The owner deposits; the base is a wide safety position over the band.",
                "MandateVault(vault).deposit(amount0, amount1);\nMandateVault(vault).rebaseBase();",
              ],
              [
                "Let the allocator work",
                "The allocator proposes ranges. A move that breaks the mandate is refused with an on-chain receipt (PolicyViolationRejected) and changes nothing; the owner can always exit.",
                "MandateVault(vault).setActive(Plan({tickLower, tickUpper, liquidity, expectedTick, maxTickSlippage, deadline}));\nMandateVault(vault).withdraw(10_000); // the owner, any time",
              ],
            ].map(([t, d, code], i) => (
              <li key={t} className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
                <div>
                  <p className="flex items-center gap-2 font-medium">
                    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-fg text-xs font-semibold text-bg">{i + 1}</span>
                    {t}
                  </p>
                  <p className="mt-1 text-sm leading-relaxed text-muted">{d}</p>
                </div>
                <Code>{code}</Code>
              </li>
            ))}
          </ol>
        </Section>

        <Section id="mandate" title="The mandate" lede="What the curator sets, per pool. The values shown are the demo's (sUSDe/USDe).">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr>
                  <th className={th}>Field</th>
                  <th className={th}>Demo value</th>
                  <th className={th}>What it means</th>
                </tr>
              </thead>
              <tbody>
                {MANDATE_ROWS.map(([f, v, m]) => (
                  <tr key={f}>
                    <td className={`${td} font-mono text-xs`}>{f}</td>
                    <td className={`${td} whitespace-nowrap`}>{v}</td>
                    <td className={`${td} text-muted`}>{m}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-sm text-muted">Swaps are never blocked, and the owner's exit never reads the oracle: the mandate binds only the people who move liquidity.</p>
        </Section>

        <Section id="reference" title="Reference prices" lede="The hook takes any INavOracle, so the source of fair value is a choice per pool, with no change to the hook.">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr>
                  <th className={th}>Contract</th>
                  <th className={th}>Fair value from</th>
                  <th className={th}>For</th>
                </tr>
              </thead>
              <tbody>
                {[
                  ["NavOracle", "the token's own ERC-4626 rate (convertToAssets), growth capped per day", "a yield token on the pool's chain (sUSDe, sDAI)"],
                  ["ReactiveNavOracle", "the same rate read on another chain, relayed by Reactive Network", "the pool on an L2, the token's vault on Ethereum"],
                  ["FeedNavOracle", "a RedStone or Chainlink push feed, optionally × a base (staking rate × market price)", "LSTs, tokenized funds, any pair with a feed"],
                  ["RedStoneAdapterFeed", "RedStone's on-chain adapter read by data feed id", "RedStone ids without a feed contract, e.g. tokenized funds' NAV (syrupUSDC, ACRED, BUIDL)"],
                ].map(([c, f, w]) => (
                  <tr key={c}>
                    <td className={`${td} font-mono text-xs`}>{c}</td>
                    <td className={td}>{f}</td>
                    <td className={`${td} text-muted`}>{w}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <Section
          id="agents"
          title="For allocators and agents"
          lede="Ask the pool before you sign: read-only, no key, nothing sent. It reads the chain and simulates the move with the hook's own rules."
        >
          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <p className="text-sm font-medium">From a terminal</p>
              <Code>{"pnpm --filter @substrate/preflight check\n# defaults to the live Unichain Sepolia pool; RPC_URL / DEPLOYMENTS for another"}</Code>
            </div>
            <div>
              <p className="text-sm font-medium">As an MCP server (pool_state, suggest_range, can_rebalance)</p>
              <Code>{'{ "mcpServers": { "substrate": {\n  "command": "pnpm",\n  "args": ["--dir", "/path/to/Substrate", "--filter", "@substrate/preflight", "mcp"] } } }'}</Code>
            </div>
          </div>
          <p className="mt-3 text-sm text-muted">
            From code: <span className="font-mono text-xs">canRebalance</span>, <span className="font-mono text-xs">suggestRange</span>,{" "}
            <span className="font-mono text-xs">checkRange</span> in <span className="font-mono text-xs">packages/preflight</span>. In the live attack the agent's
            preflight said “would be refused: EXEC_DEVIATION”, and the chain agreed.
          </p>
        </Section>

        <Section id="verify" title="Check it yourself" lede="Every number on this site is reproducible from the repository.">
          <Code>
            {`make claims        # every guarantee, the test that checks it, PASS / FAIL now
cd contracts && forge test           # 131 tests: unit, invariants, mainnet forks
python3 tools/mutation/mutate.py     # 81 targeted mutants, all killed
make incidents     # the Gamma exploit, Beefy and Arrakis replays (archive RPC in .env)
make fork && make deploy && make demo   # the recorded demo, on a mainnet fork`}
          </Code>
        </Section>
      </div>
    </div>
  );
}
