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

function More({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button onClick={onClick} className="group inline-flex items-center gap-1 text-sm font-medium">
      {children} <ArrowRight size={14} className="transition-transform duration-150 group-hover:translate-x-0.5" />
    </button>
  );
}

const H2 = ({ children }: { children: ReactNode }) => <h2 className="font-display text-3xl font-semibold">{children}</h2>;
const Num = ({ n }: { n: number }) => (
  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-fg text-xs font-semibold text-bg">{n}</span>
);
const Tx = ({ hash }: { hash: string }) => (
  <a href={explorerTx(1301, hash)} target="_blank" rel="noreferrer" className="text-muted underline underline-offset-2 hover:text-fg">
    tx
  </a>
);
/** between the steps of a flow: down on a phone, right from md up */
const Flow = () => <ArrowRight size={20} className="mx-auto shrink-0 rotate-90 self-center text-muted md:rotate-0" aria-hidden />;

/** the product's own output: a real refusal on the live pool, next to the twin that took the same move */
function Receipt() {
  return (
    <div className="rounded-3xl bg-card p-6 shadow-[var(--shadow-card)]" aria-label="A refusal on the live pool">
      <p className="text-sm text-muted">A live example on Unichain Sepolia</p>
      <p className="mt-2 text-sm">Price pushed 28 bps. One block later a Claude agent rebalances.</p>
      <div className="mt-4 space-y-3">
        <div className="rounded-2xl bg-bad-bg p-4">
          <p className="font-display flex items-center gap-2 text-2xl font-semibold text-bad">
            <X size={22} strokeWidth={3} /> Refused
          </p>
          <p className="mt-1 text-sm">
            With the hook: the price hasn't held yet. <Tx hash={REFUSED_TX} />
          </p>
        </div>
        <div className="rounded-2xl bg-card-2 p-4">
          <p className="font-display flex items-center gap-2 text-xl font-semibold">
            <Check size={20} strokeWidth={3} /> Executed
          </p>
          <p className="mt-1 text-sm text-muted">
            The same move on a twin pool without it. <Tx hash={TWIN_TX} />
          </p>
        </div>
      </div>
    </div>
  );
}

function UseCard({ who, steps, foot, cta, onClick }: { who: string; steps: [string, ReactNode][]; foot?: ReactNode; cta: string; onClick: () => void }) {
  return (
    <div className="flex flex-col rounded-2xl bg-card-2 p-6">
      <p className="font-display text-xl font-semibold">{who}</p>
      <ol className="mt-4 space-y-3">
        {steps.map(([t, d], i) => (
          <li key={t} className="flex gap-3">
            <Num n={i + 1} />
            <p className="text-sm leading-relaxed">
              <span className="font-medium">{t}</span>
              <span className="block text-muted">{d}</span>
            </p>
          </li>
        ))}
      </ol>
      {foot && <div className="mt-4 text-sm text-muted">{foot}</div>}
      <div className="mt-auto pt-5">
        <More onClick={onClick}>{cta}</More>
      </div>
    </div>
  );
}

const PROOF: { n: string; label: string; to: Page }[] = [
  { n: "0 / 292", label: "honest moves held back: 30 days of a real Uniswap pool's busiest managers", to: "evidence" },
  { n: "0 / 8", label: "rebalances held back: Arrakis running Maple's syrupUSDC pool on Uniswap v4", to: "evidence" },
  { n: "6 s", label: "for fair value to reach the pool from Ethereum, through Reactive Network", to: "live" },
];

/** The front page, in the order a newcomer asks: what is it, what's the problem, how does it work, how do I use it, does it hold. */
export function Overview({ go }: { go: (p: Page) => void }) {
  const files = useTestnetFiles();
  const hook = files.data?.d.enforceHook;

  return (
    <div className="pb-10">
      {/* what it is */}
      <section className="mt-8 grid items-center gap-10 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div>
          <p className="text-sm text-muted">A Uniswap v4 hook, live on Unichain Sepolia</p>
          <h1 className="font-display mt-3 text-4xl font-semibold leading-[1.05] sm:text-5xl">Rules for whoever manages your pool's liquidity.</h1>
          <p className="mt-5 max-w-xl text-[17px] leading-relaxed text-muted">
            Token issuers hand their liquidity to market makers, vaults and AI agents. Substrate lets the issuer set the rules, and the pool refuses every move that
            breaks them.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Button primary onClick={() => go("play")}>
              Try to fool it <ArrowRight size={16} />
            </Button>
            <Button onClick={() => go("docs")}>Use the hook</Button>
            <Button onClick={() => go("demo")}>Watch the demo</Button>
          </div>
        </div>
        <Receipt />
      </section>

      {/* the problem, with the real case that sizes it */}
      <section className="mt-24 grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div>
          <H2>The problem</H2>
          <p className="font-display tabular mt-5 text-6xl font-semibold">$3.4M</p>
          <p className="mt-2 max-w-md text-muted">drained from Gamma's vaults in January 2024 this way.</p>
          <button
            onClick={() => go("evidence")}
            className="group mt-5 inline-flex items-center gap-2 rounded-full bg-ok-bg px-4 py-2 text-left text-sm transition-transform duration-150 ease-[var(--ease-out)] hover:scale-[1.01]"
          >
            <Check size={16} strokeWidth={3} className="shrink-0 text-ok" />
            <span>
              Replayed through the hook: <span className="font-semibold">all 32 attack deposits refused</span>
            </span>
            <ArrowRight size={14} className="shrink-0 transition-transform duration-150 group-hover:translate-x-0.5" />
          </button>
        </div>
        <div>
          <ol className="space-y-3">
            {[
              "An attacker pushes the pool's price with a flash loan.",
              "The vault adds liquidity at that fake price.",
              "The price comes back. What the vault lost, the attacker keeps.",
            ].map((t, i) => (
              <li key={t} className="flex items-center gap-3 rounded-2xl bg-card-2 p-4">
                <Num n={i + 1} />
                <span>{t}</span>
              </li>
            ))}
          </ol>
          <p className="mt-4 text-sm text-muted">Today the pool accepts any move. Each operator guards itself, if at all.</p>
        </div>
      </section>

      {/* how it works: one move, three checks, two outcomes */}
      <section className="mt-24">
        <H2>How it works</H2>
        <p className="mt-2 max-w-2xl text-[16px] leading-relaxed text-muted">
          The issuer writes a <Term k="mandate">mandate</Term>. The hook checks every liquidity move against it, inside the pool.
        </p>
        <div className="mt-6 grid gap-3 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1.5fr)_auto_minmax(0,1fr)]">
          <div className="rounded-2xl bg-card-2 p-5">
            <p className="font-medium">A move arrives</p>
            <p className="mt-2 text-sm leading-relaxed text-muted">An add or remove from a market maker, a vault or an AI agent.</p>
          </div>
          <Flow />
          <div className="rounded-2xl bg-card-2 p-5">
            <p className="font-medium">The hook asks three things</p>
            <ul className="mt-3 space-y-2.5 text-sm">
              {[
                ["Has the price held?", <>vs its 10-minute <Term k="memory">memory</Term></>],
                ["Is it near fair value?", <>the token's <Term k="nav">NAV</Term>, within a <Term k="band">band</Term></>],
                ["Does the move fit?", <>range width, size, cooldown</>],
              ].map(([q, d]) => (
                <li key={String(q)} className="flex gap-2">
                  <Check size={16} strokeWidth={3} className="mt-0.5 shrink-0 text-ok" />
                  <span>
                    <span className="font-medium">{q}</span> <span className="text-muted">{d}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <Flow />
          <div className="grid gap-3">
            <div className="rounded-2xl bg-ok-bg p-4">
              <p className="flex items-center gap-2 font-semibold text-ok">
                <Check size={16} strokeWidth={3} /> Executed
              </p>
              <p className="mt-1 text-sm text-muted">all three hold</p>
            </div>
            <div className="rounded-2xl bg-bad-bg p-4">
              <p className="flex items-center gap-2 font-semibold text-bad">
                <X size={16} strokeWidth={3} /> Refused
              </p>
              <p className="mt-1 text-sm text-muted">with a receipt on chain</p>
            </div>
          </div>
        </div>
        <p className="mt-4 text-sm text-muted">
          Swaps and the owner's exit are never blocked. A <Term k="twin">twin pool</Term> without the hook takes the same moves, so what it saves is measured.
        </p>
      </section>

      {/* how to use it, for each side */}
      <section className="mt-24">
        <H2>How to use it</H2>
        <div className="mt-6 grid gap-3 md:grid-cols-2">
          <UseCard
            who="For token issuers"
            steps={[
              ["Pick fair value", "The token's NAV, a Reactive relay or a RedStone feed."],
              ["Create the pool", "Closed to everyone but your vaults, or open to any LP. The factory makes it and its twin."],
              ["Admit your operator's vault", "Its every move is checked against your mandate."],
            ]}
            foot={
              hook && (
                <>
                  Hook on Unichain Sepolia: <CopyAddress address={hook} />
                </>
              )
            }
            cta="Addresses and the calls"
            onClick={() => go("docs")}
          />
          <UseCard
            who="For market makers and AI agents"
            steps={[
              ["Add the MCP server", "Read-only, no key needed."],
              ["Ask before you sign", <>can_rebalance tells you if the pool would refuse.</>],
              ["Send the move", "Through your vault, as usual."],
            ]}
            cta="Connect an agent"
            onClick={() => go("docs")}
          />
        </div>
      </section>

      {/* what it costs honest operators, and that it runs */}
      <section className="mt-24">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <H2>The proof</H2>
          <More onClick={() => go("evidence")}>All the evidence</More>
        </div>
        <div className="mt-6 grid gap-3 sm:grid-cols-3">
          {PROOF.map((p) => (
            <button
              key={p.n}
              onClick={() => go(p.to)}
              className="flex flex-col rounded-2xl bg-card-2 p-5 text-left transition-colors duration-150 hover:bg-[color-mix(in_oklab,var(--card-2)_70%,var(--border))]"
            >
              <span className="font-display tabular text-3xl font-semibold">{p.n}</span>
              <span className="mt-2 text-sm leading-relaxed text-muted">{p.label}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
