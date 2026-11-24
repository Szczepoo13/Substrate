import { useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import { codeUrl, DEMO_MANDATE, REPO } from "@/lib/constants";
import { chainName, explorerAddress, shortAddr, sourcifyUrl } from "@/lib/format";
import { contractRows, Ext, useTestnetFiles } from "./OnTestnet";
import { Term } from "./Term";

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
  ["maxDiscountBps / premiumTolBps", `${DEMO_MANDATE.maxDiscountBps} and ${DEMO_MANDATE.premiumTolBps} bps`, "How far under and over fair value the price may be."],
  ["maxExecDeviationBps", `${DEMO_MANDATE.maxExecDeviationBps} bps`, "Last close against the price memory. Stops a just-pushed price."],
  ["maxIntraBlockBps", `${DEMO_MANDATE.maxIntraBlockBps} bps`, "Price move inside the block. Stops a sandwich."],
  ["emaTauSec", `${DEMO_MANDATE.emaTauSec} s`, "How fast the price memory follows the price."],
  ["minActiveWidth / maxActiveWidth", `${DEMO_MANDATE.minActiveWidth} to ${DEMO_MANDATE.maxActiveWidth} ticks`, "Allowed range width."],
  ["activeMarginTicks", `${DEMO_MANDATE.activeMarginTicks} ticks`, "The range must cover price, memory and fair value."],
  ["maxActiveRatio", `1/${DEMO_MANDATE.maxActiveRatio} of the base`, "Range size vs the vault's base."],
  ["activeCooldown", `${DEMO_MANDATE.activeCooldownSec / 3600} h`, "Time between range changes."],
  ["baseDriftTicks", `${DEMO_MANDATE.baseDriftTicks} ticks`, "Drift before the base is re-centred."],
  ["maxOracleAge", `${DEMO_MANDATE.maxOracleAgeSec / 3600} h`, "If fair value is older, moves are refused. Exits still work."],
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
          The issuer creates a pool with a <Term k="mandate">mandate</Term>. Vaults hold the liquidity and an <Term k="allocator">allocator</Term> moves it. The code is in{" "}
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
                The hook: <CopyAddress address={hook.address} /> on {chainName(hook.chain)}. All verified on Sourcify.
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
                      <td className={`${td} whitespace-nowrap pr-0 text-right text-muted`}>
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

        <Section id="create" title="Create a mandate pool" lede="Five calls. The deploy script in the repository makes exactly these.">
          <ol className="space-y-5">
            {[
              [
                "Pick the reference price (fair value)",
                "The token's NAV, a relay of it, or a RedStone / Chainlink feed.",
                "NavOracle oracle = new NavOracle(IERC4626(yieldToken), 1e15); // + at most 0.1% a day",
              ],
              [
                "Create the pool and its twin",
                "As an allowlisted curator. A closed pool takes liquidity only from approved vaults. An open one also lets anyone else provide liquidity, and every vault is still checked.",
                "(PoolKey protectedKey, PoolKey twinKey) = factory.createMandatePool(assetToken, yieldToken, mandate, oracle);\n// or, open to outside LPs:\n// factory.createOpenMandatePool(assetToken, yieldToken, mandate, oracle);",
              ],
              [
                "Create a vault and admit it",
                "A vault moves liquidity only once the curator approves it.",
                "address vault = factory.createVault(protectedKey, allocator);\nhook.setVaultApproval(protectedKey.toId(), vault, true); // the curator",
              ],
              [
                "Deposit and place the base",
                "The base is a wide safety position.",
                "MandateVault(vault).deposit(amount0, amount1);\nMandateVault(vault).rebaseBase();",
              ],
              [
                "Let the allocator work",
                "A bad move is refused with a receipt (PolicyViolationRejected). The owner can always exit.",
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

        <Section id="mandate" title="The mandate" lede="Set per pool. Values from the demo (sUSDe/USDe).">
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
          <p className="mt-3 text-sm text-muted">Swaps and the owner's exit are never blocked.</p>
        </Section>

        <Section id="reference" title="Reference prices" lede="Any INavOracle works. Pick one per pool.">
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
                  ["NavOracle", "the token's ERC-4626 rate", "yield tokens (sUSDe, sDAI)"],
                  ["ReactiveNavOracle", "that rate from another chain, via Reactive", "a pool on an L2, the token on Ethereum"],
                  ["FeedNavOracle", "a RedStone or Chainlink feed", "LSTs, tokenized funds"],
                  ["RedStoneAdapterFeed", "a RedStone feed id", "fund NAVs (syrupUSDC, ACRED, BUIDL)"],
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
          lede="Ask the pool before you sign. Read-only, no key."
        >
          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <p className="text-sm font-medium">From a terminal</p>
              <Code>{"pnpm --filter @substrate/preflight check\n# checks the live Unichain Sepolia pool by default\n# set RPC_URL and DEPLOYMENTS for another pool"}</Code>
            </div>
            <div>
              <p className="text-sm font-medium">As an MCP server (pool_state, suggest_range, can_rebalance)</p>
              <Code>{'{ "mcpServers": { "substrate": {\n  "command": "pnpm",\n  "args": ["--dir", "/path/to/Substrate", "--filter", "@substrate/preflight", "mcp"] } } }'}</Code>
            </div>
          </div>
          <p className="mt-3 text-sm text-muted">
            From your own code, call <span className="font-mono">canRebalance</span> and <span className="font-mono">suggestRange</span> from the{" "}
            <a href={codeUrl("packages/preflight")} target="_blank" rel="noreferrer" className="font-medium text-fg underline decoration-border underline-offset-4 hover:decoration-fg">
              preflight package
            </a>
            .
          </p>
        </Section>

        <Section id="verify" title="Check it yourself" lede="Every number here, from the repository.">
          <Code>
            {`make claims        # every guarantee, the test that checks it, PASS / FAIL now
cd contracts && forge test           # 157 tests: unit, invariants, mainnet forks
python3 tools/mutation/mutate.py     # 81 targeted mutants, all killed
make incidents     # the Gamma exploit, Beefy and Arrakis replays (archive RPC in .env)
make fork && make deploy && make demo   # the recorded demo, on a mainnet fork`}
          </Code>
        </Section>
      </div>
    </div>
  );
}
