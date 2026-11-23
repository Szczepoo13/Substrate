import type { ReactNode } from "react";
import { ArrowRight, Check, X } from "lucide-react";
import { explorerTx } from "@/lib/format";
import { CopyAddress } from "./Docs";
import { useTestnetFiles } from "./OnTestnet";
import { Term } from "./Term";

export type Page = "demo" | "play" | "evidence" | "live" | "docs";

const REFUSED_TX = "0x50535f7763329527c3c16d73d457bb11b2e43c012e38c244ac91693f12601f1e";
const TWIN_TX = "0x231ff7de9df0f0c8b3a0b75d8d42edc238301b46b619975e470fa7a3b2392d61";

function Button({ onClick, children, primary }: { onClick: () => void; children: ReactNode; primary?: boolean }) {
  return (
    <button
      onClick={onClick}
      className={
        primary
          ? "inline-flex items-center gap-2 rounded-full bg-fg px-5 py-2.5 text-sm font-semibold text-bg transition-transform duration-150 ease-[var(--ease-out)] hover:scale-[1.02] active:scale-[0.97]"
          : "inline-flex items-center gap-2 rounded-full border border-border px-5 py-2.5 text-sm font-medium transition-colors duration-150 hover:border-fg"
      }
    >
      {children}
    </button>
  );
}

function SectionTitle({ children, lede }: { children: ReactNode; lede?: ReactNode }) {
  return (
    <div className="max-w-3xl">
      <h2 className="font-display text-3xl font-semibold">{children}</h2>
      {lede && <p className="mt-2 text-[16px] leading-relaxed text-muted">{lede}</p>}
    </div>
  );
}

/** the product's own output: the hook's refusal of a real agent's move on the live pool, next to the twin that took it */
function Receipt() {
  return (
    <div className="rounded-3xl bg-card p-6 shadow-[var(--shadow-card)]" aria-label="A refusal on the live pool">
      <p className="text-xs text-muted">Unichain Sepolia · the live pool · 20 November</p>
      <p className="mt-3 text-sm">An attacker pushes the price 28 bps. One block later a real Claude agent proposes a careful range.</p>
      <div className="mt-5 space-y-3">
        <div className="rounded-2xl bg-bad-bg p-4">
          <p className="font-display flex items-center gap-2 text-2xl font-semibold text-bad">
            <X size={22} strokeWidth={3} /> Refused
          </p>
          <p className="mt-1 text-sm">
            Protected pool: the price is 28 bps from where it has been trading (limit 5).{" "}
            <a href={explorerTx(1301, REFUSED_TX)} target="_blank" rel="noreferrer" className="text-muted underline underline-offset-2 hover:text-fg">
              tx
            </a>
          </p>
        </div>
        <div className="rounded-2xl bg-card-2 p-4">
          <p className="font-display flex items-center gap-2 text-xl font-semibold">
            <Check size={20} strokeWidth={3} /> Executed
          </p>
          <p className="mt-1 text-sm text-muted">
            The unprotected twin took the same move.{" "}
            <a href={explorerTx(1301, TWIN_TX)} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-fg">
              tx
            </a>
          </p>
        </div>
      </div>
    </div>
  );
}

const PROOF: { n: string; label: ReactNode; to: Page; cta: string }[] = [
  { n: "32 / 32", label: "attack deposits refused when the Gamma exploit (Arbitrum, January 2024) is replayed through the hook's rules", to: "evidence", cta: "The replay" },
  { n: "Refused on chain", label: "a real AI agent's rebalance, one block after a price push, on the live Unichain Sepolia pool", to: "live", cta: "Live on testnet" },
  { n: "0 / 292", label: "honest moves held back over 30 days of the busiest market makers on the real wstETH/WETH pool", to: "evidence", cta: "The cost" },
  { n: "0 / 8", label: "rebalances held back for Arrakis running Maple's syrupUSDC liquidity on Uniswap v4", to: "evidence", cta: "Issuer's pool" },
  { n: "6 s", label: "for fair value to travel from Ethereum to the pool through Reactive Network; vaults re-centre themselves, no keeper", to: "live", cta: "The flow" },
  { n: "16 / 16", label: "guarantees, each checked by a test that passes now (131 Foundry tests, 81 of 81 targeted mutants killed)", to: "docs", cta: "Check it" },
];

/** The front page: what it is and for whom, the problem, how it works, the proof, and how to use it. */
export function Overview({ go }: { go: (p: Page) => void }) {
  const files = useTestnetFiles();
  const hook = files.data?.d.enforceHook;

  return (
    <div className="pb-10">
      {/* what it is, for whom, one hard fact, the next step */}
      <section className="mt-8 grid items-center gap-10 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div>
          <h1 className="font-display text-4xl font-semibold leading-[1.05] sm:text-5xl">The pool refuses a rebalance onto a pushed price.</h1>
          <p className="mt-5 max-w-xl text-[17px] leading-relaxed text-muted">
            Substrate is a Uniswap v4 hook for token issuers whose liquidity is run by market makers, bots or AI agents. The issuer writes the rules, the{" "}
            <Term k="mandate">mandate</Term>; the pool checks every liquidity move against them and refuses the bad ones before they execute. Swaps and the owner's
            exit are never blocked.
          </p>
          <p className="mt-5 inline-flex rounded-full bg-card-2 px-4 py-2 text-sm">
            Replayed on the Gamma exploit: <span className="ml-1 font-semibold">all 32 attack deposits refused.</span>
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Button primary onClick={() => go("play")}>
              Try to fool it <ArrowRight size={16} />
            </Button>
            <Button onClick={() => go("demo")}>Watch the demo</Button>
            <Button onClick={() => go("docs")}>Use the hook</Button>
          </div>
        </div>
        <Receipt />
      </section>

      {/* the problem */}
      <section className="mt-24">
        <SectionTitle>The problem</SectionTitle>
        <div className="mt-6 grid gap-3 md:grid-cols-3">
          {[
            ["Issuers hand liquidity to operators", "Token projects pay market makers, vault managers and now AI agents to run their DEX liquidity. Maple's syrupUSDC pool on Uniswap v4 is run by Arrakis."],
            ["A pushed price is how it gets drained", "Push the price, then let the manager act on it. Gamma's vaults lost $3.4–6.2M this way in January 2024, through deposits at a flash-pushed price."],
            ["Today the pool accepts any move", "Guards live in each operator's own code, if at all. The issuer has to trust them, and the operator's reports."],
          ].map(([t, d]) => (
            <div key={t} className="rounded-2xl bg-card-2 p-5">
              <p className="font-medium">{t}</p>
              <p className="mt-2 text-sm leading-relaxed text-muted">{d}</p>
            </div>
          ))}
        </div>
      </section>

      {/* how it works */}
      <section className="mt-24">
        <SectionTitle lede="Three checks on every add and remove, enforced by the pool itself.">How it works</SectionTitle>
        <ol className="mt-6 grid gap-3 md:grid-cols-3">
          {[
            [
              "It remembers the price",
              <>
                The hook records each block's close and a 10-minute average: the <Term k="memory">price memory</Term>. A price pushed a block ago doesn't match it, so
                the move waits until the price has held.
              </>,
            ],
            [
              "It knows fair value",
              <>
                Liquidity may move only inside a <Term k="band">band</Term> around fair value: the token's own NAV, relayed across chains by Reactive Network, or a
                RedStone feed.
              </>,
            ],
            [
              "It refuses, and measures",
              <>
                A move that breaks the mandate is refused with an on-chain receipt. An identical <Term k="twin">twin pool</Term> without the rules executes it, so
                what the hook saved is measured, not modelled.
              </>,
            ],
          ].map(([t, d], i) => (
            <li key={String(t)} className="rounded-2xl bg-card-2 p-5">
              <span className="grid h-7 w-7 place-items-center rounded-full bg-fg text-sm font-semibold text-bg">{i + 1}</span>
              <p className="mt-3 font-medium">{t}</p>
              <p className="mt-2 text-sm leading-relaxed text-muted">{d}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* proof */}
      <section className="mt-24">
        <SectionTitle lede="It stops the attack, it costs honest operators nothing, and it runs live today.">The proof</SectionTitle>
        <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {PROOF.map((p) => (
            <button
              key={p.n + p.cta}
              onClick={() => go(p.to)}
              className="group flex flex-col rounded-2xl bg-card-2 p-5 text-left transition-colors duration-150 hover:bg-[color-mix(in_oklab,var(--card-2)_70%,var(--border))]"
            >
              <span className="font-display tabular text-3xl font-semibold">{p.n}</span>
              <span className="mt-2 text-sm leading-relaxed text-muted">{p.label}</span>
              <span className="mt-4 inline-flex items-center gap-1 text-sm font-medium">
                {p.cta} <ArrowRight size={14} className="transition-transform duration-150 group-hover:translate-x-0.5" />
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* use it */}
      <section className="mt-24">
        <SectionTitle>Use it</SectionTitle>
        <div className="mt-6 grid gap-3 md:grid-cols-2">
          <div className="rounded-2xl bg-card-2 p-5">
            <p className="font-medium">Give your pool a mandate</p>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Pick a fair-value source, create the pool and its twin with the factory, admit your operator's vault. Live on Unichain Sepolia
              {hook && (
                <>
                  : hook <CopyAddress address={hook} />
                </>
              )}
              .
            </p>
            <button onClick={() => go("docs")} className="mt-4 inline-flex items-center gap-1 text-sm font-medium">
              Addresses and the five calls <ArrowRight size={14} />
            </button>
          </div>
          <div className="rounded-2xl bg-card-2 p-5">
            <p className="font-medium">Ask before you sign</p>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Bots and AI agents check a move against the pool first: an MCP server with <span className="font-mono text-xs">pool_state</span>,{" "}
              <span className="font-mono text-xs">suggest_range</span> and <span className="font-mono text-xs">can_rebalance</span>. Read-only, no key.
            </p>
            <button onClick={() => go("docs")} className="mt-4 inline-flex items-center gap-1 text-sm font-medium">
              Connect an agent <ArrowRight size={14} />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
