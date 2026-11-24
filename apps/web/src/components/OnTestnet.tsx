import { useQuery } from "@tanstack/react-query";
import { ArrowRight, ArrowUpRight, Check } from "lucide-react";
import type { ReactNode } from "react";
import { createPublicClient, decodeEventLog, defineChain, fallback, http, type Address, type Hex } from "viem";
import { mandateVaultAbi, reactiveNavOracleAbi } from "@substrate/abi";
import { REASONS } from "@adh/types.ts";
import { REASON_PLAIN, REASON_TEXT } from "@/lib/constants";
import { REASON_SHORT } from "@/lib/glossary";
import { Term } from "./Term";
import { chainName, explorerAddress, explorerTx, fmtNav, shortAddr, shortHash, sourcifyUrl } from "@/lib/format";

export const UNICHAIN_SEPOLIA = 1301;
/** public RPCs, tried in order (one being down must not blank the page) */
const RPCS = [import.meta.env.VITE_UNICHAIN_SEPOLIA_RPC, "https://unichain-sepolia-rpc.publicnode.com", "https://sepolia.unichain.org"].filter(Boolean) as string[];

export interface Deployed {
  enforceHook: Address;
  shadowHook: Address;
  factory: Address;
  vaultImpl: Address;
  oracle: Address;
  rebaseTrigger: Address;
  setup: { enforceVaults: Address[]; shadowVaults: Address[] };
}

interface LiveMove {
  key: string;
  tx: Hex;
  block: bigint;
  vault: string;
  pool: "Protected" | "Twin";
  approved: boolean;
  reason?: string;
  ts?: number;
}

const LABELS = ["range bot", "AI agent", "greedy MM"];
/** how far back the live feed looks (1 block/s on Unichain Sepolia: ~14 h); public RPCs cap getLogs ranges */
const LOOKBACK = 50_000n;

/** The latest allocator moves on the live pools, decoded from the vaults' events. */
async function liveMoves(d: Deployed): Promise<LiveMove[]> {
  const vaults = [...d.setup.enforceVaults, ...d.setup.shadowVaults];
  const bn = await client.getBlockNumber();
  // [bn - LOOKBACK + 1, bn]: exactly LOOKBACK blocks, inside the usual public getLogs cap
  const logs = await client.getLogs({ address: vaults, fromBlock: bn >= LOOKBACK ? bn - LOOKBACK + 1n : 0n, toBlock: bn });
  const moves: LiveMove[] = [];
  for (const l of logs) {
    let ev: { eventName: string; args: Record<string, unknown> };
    try {
      ev = decodeEventLog({ abi: mandateVaultAbi, data: l.data, topics: l.topics }) as never;
    } catch {
      continue;
    }
    if (ev.eventName !== "ActiveSet" && ev.eventName !== "PolicyViolationRejected") continue;
    if (ev.eventName === "PolicyViolationRejected" && Number(ev.args.action ?? 0) !== 0) continue; // a refused rebase isn't a move
    const i = vaults.findIndex((v) => v.toLowerCase() === l.address.toLowerCase());
    const protectedPool = i < d.setup.enforceVaults.length;
    moves.push({
      key: `${l.transactionHash}-${l.logIndex}`,
      tx: l.transactionHash as Hex,
      block: l.blockNumber as bigint,
      vault: LABELS[i % d.setup.enforceVaults.length] ?? "allocator",
      pool: protectedPool ? "Protected" : "Twin",
      approved: ev.eventName === "ActiveSet",
      reason: ev.eventName === "PolicyViolationRejected" ? REASONS[Number(ev.args.reason)] : undefined,
    });
  }
  const latest = moves.sort((a, b) => (a.block === b.block ? 0 : a.block > b.block ? -1 : 1)).slice(0, 6);
  const blocks = [...new Set(latest.map((m) => m.block))];
  const times = await Promise.all(blocks.map((b) => client.getBlock({ blockNumber: b }).then((x) => Number(x.timestamp))));
  return latest.map((m) => ({ ...m, ts: times[blocks.indexOf(m.block)] }));
}
interface Relay {
  origin: { chainId: number; contract: Address; tx: string; timestamp?: number };
  destination: { chainId: number; contract: Address; tx: string };
  seconds: number;
}
interface Evidence {
  reactiveContract: { chainId: number; address: Address };
  navRelay: Relay;
  /** the latest relay (23.11), when there is one */
  navRelaySecond?: Relay;
  rebaseTrigger: { swap: { tx: string }; callbacks: { vault: string; tx: string }[]; seconds: number; result?: string };
}
interface Smoke {
  results: { step: string; tx?: string; ok: boolean; note: string }[];
}
interface Attack {
  at: string;
  news: string;
  agent?: "live" | "replay";
  steps: { step: string; tx?: Hex; note: string }[];
}
export interface Bundle {
  d: Deployed;
  ev: Evidence;
  smoke: Smoke;
  beacon: Address;
  attack?: Attack;
}

async function json<T>(name: string): Promise<T> {
  const r = await fetch(`${import.meta.env.BASE_URL}deployments/${name}`, { cache: "no-store" });
  if (!r.ok) throw new Error(`${name}: ${r.status}`);
  return (await r.json()) as T;
}

const client = createPublicClient({
  chain: defineChain({ id: UNICHAIN_SEPOLIA, name: "Unichain Sepolia", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: RPCS } } }),
  transport: fallback(RPCS.map((u) => http(u))),
});

export function ago(sec: number): string {
  const s = Math.max(0, Math.round(Date.now() / 1000 - sec));
  if (s < 90) return `${s} s ago`;
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 129600) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

export function Ext({ href, children, mono }: { href?: string; children: ReactNode; mono?: boolean }) {
  if (!href) return <span className={mono ? "font-mono text-xs" : undefined}>{children}</span>;
  return (
    <a href={href} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-0.5 underline-offset-2 transition-colors duration-150 hover:text-fg hover:underline ${mono ? "font-mono text-xs" : ""}`}>
      {children}
      <ArrowUpRight size={12} className="shrink-0" />
    </a>
  );
}


/** The testnet deployment files (committed): addresses, the Reactive evidence, the smoke test, the recorded attack. */
export function useTestnetFiles() {
  return useQuery({
    queryKey: ["testnet-files"],
    staleTime: Infinity,
    queryFn: async (): Promise<Bundle> => {
      const [d, ev, smoke, origin, attack] = await Promise.all([
        json<Deployed>("unichain-sepolia.json"),
        json<Evidence>("reactive-live.json"),
        json<Smoke>("unichain-sepolia-smoke.json"),
        json<{ navBeacon: Address }>("sepolia.json"),
        json<Attack>("unichain-sepolia-attack.json").catch(() => undefined),
      ]);
      return { d, ev, smoke, beacon: origin.navBeacon, attack };
    },
  });
}

/** every contract of the deployment, what it is, and where */
export function contractRows(b: Bundle): { name: string; role: string; chain: number; address: Address }[] {
  const { d, ev, beacon } = b;
  return [
    { name: "SubstrateMandateHook (protected)", role: "Checks every add and remove, and refuses what breaks the mandate", chain: UNICHAIN_SEPOLIA, address: d.enforceHook },
    { name: "SubstrateMandateHook (twin)", role: "The same hook on the twin: executes all, records what it would refuse", chain: UNICHAIN_SEPOLIA, address: d.shadowHook },
    { name: "PoolFactory", role: "Creates mandate pools, their twins and vaults", chain: UNICHAIN_SEPOLIA, address: d.factory },
    { name: "MandateVault (implementation)", role: "Vault code: the owner deposits and exits, the allocator moves ranges", chain: UNICHAIN_SEPOLIA, address: d.vaultImpl },
    { name: "ReactiveNavOracle", role: "The fair value the hook reads, written by Reactive", chain: UNICHAIN_SEPOLIA, address: d.oracle },
    { name: "RebaseTrigger", role: "Re-centres the vaults' base, called by Reactive", chain: UNICHAIN_SEPOLIA, address: d.rebaseTrigger },
    { name: "SubstrateReactive", role: "Watches the NAV beacon and the pool, sends the callbacks", chain: ev.reactiveContract.chainId, address: ev.reactiveContract.address },
    { name: "NavBeacon", role: "Posts the token's NAV on Ethereum (anyone may poke it)", chain: 11155111, address: beacon },
  ];
}

const th = "pb-2 pr-4 text-left text-xs font-normal text-muted";
const td = "border-t border-border py-2.5 pr-4 align-top";

function Card({ k, v, sub, dot }: { k: string; v: ReactNode; sub: ReactNode; dot?: "ok" | "bad" | "wait" }) {
  return (
    <div className="rounded-2xl bg-card-2 p-5">
      <p className="flex items-center gap-2 text-sm text-muted">
        {dot &&<span className={`h-2 w-2 rounded-full ${dot === "ok" ? "bg-ok" : dot === "bad" ? "bg-bad" : "bg-muted"}`} aria-hidden />}
        {k}
      </p>
      <p className="font-display mt-2 text-2xl font-semibold">{v}</p>
      <p className="mt-1 text-sm leading-relaxed text-muted">{sub}</p>
    </div>
  );
}

function H2({ children, lede }: { children: ReactNode; lede?: ReactNode }) {
  return (
    <div className="mb-4">
      <h2 className="font-display text-2xl font-semibold">{children}</h2>
      {lede && <p className="mt-1 max-w-3xl text-[15px] leading-relaxed text-muted">{lede}</p>}
    </div>
  );
}

/** The real deployment: what's on chain right now, and the transactions that prove each flow ran. */
export function OnTestnet({ onDocs }: { onDocs?: () => void }) {
  const files = useTestnetFiles();
  const nav = useQuery({
    queryKey: ["testnet-nav", files.data?.d.oracle],
    enabled: !!files.data,
    refetchInterval: 15_000,
    queryFn: async () => {
      const oracle = files.data!.d.oracle;
      const [rate, last] = await Promise.all([
        client.readContract({ address: oracle, abi: reactiveNavOracleAbi, functionName: "rate" }),
        client.readContract({ address: oracle, abi: reactiveNavOracleAbi, functionName: "lastUpdate" }),
      ]);
      return { rate: (rate as bigint).toString(), last: Number(last as bigint) };
    },
  });
  const moves = useQuery({
    queryKey: ["testnet-moves", files.data?.d.factory],
    enabled: !!files.data,
    refetchInterval: 15_000,
    queryFn: () => liveMoves(files.data!.d),
  });

  if (files.isError) return <p className="py-6 text-sm text-muted">No testnet deployment in this build.</p>;
  if (!files.data) return <p className="py-6 text-sm text-muted">Loading the testnet deployment…</p>;
  const { ev, smoke, attack } = files.data;
  const rc = ev.reactiveContract;
  const passed = smoke.results.filter((r) => r.ok).length;
  const relay = ev.navRelaySecond ?? ev.navRelay;
  // the hook treats the oracle as stale after a day: allocator moves then fail closed until NAV arrives again
  const stale = nav.data ? Date.now() / 1000 - nav.data.last > 86_400 : false;
  const refused = attack?.steps.find((s) => s.step.startsWith("2 setActive") && !s.step.includes("twin"));

  return (
    <div className="space-y-14">
      <section className="grid gap-3 md:grid-cols-3" aria-label="At a glance">
        <Card
          k={nav.data ? "Fair value the hook uses, read just now" : nav.isError ? "Couldn't reach Unichain Sepolia" : "Reading Unichain Sepolia…"}
          dot={nav.data ? (stale ? "bad" : "ok") : nav.isError ? "bad" : "wait"}
          v={
            <>
              <Term k="nav">NAV</Term> {nav.data ? fmtNav(nav.data.rate) : "…"}
            </>
          }
          sub={
            nav.data ? (
              <>
                USDe per sUSDe, set by Reactive Network {ago(nav.data.last)}
                {stale ? ". It is more than a day old, so the pool refuses allocator moves until the next update" : ""}.
              </>
            ) : (
              " "
            )
          }
        />
        <Card
          k="The live attack"
          dot="ok"
          v={refused?.note.startsWith("REJECTED") ? "Refused on chain" : "Recorded"}
          sub={
            attack ? (
              <>
                A real Claude agent's rebalance, one block after a 28 bps push, on {new Date(attack.at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}. The
                twin executed it.
              </>
            ) : (
              " "
            )
          }
        />
        <Card
          k="Reactive Network, no keeper"
          dot="ok"
          v={`${relay.seconds} s`}
          sub={
            <>
              From a NAV post on Ethereum Sepolia to the hook on Unichain. When the price comes back to NAV, the vaults re-centre{" "}
              {ev.rebaseTrigger.seconds < 3 ? `${ev.rebaseTrigger.seconds} to 3` : ev.rebaseTrigger.seconds} s after a swap.
            </>
          }
        />
      </section>

      {attack && <RecordedAttack a={attack} />}

      <section aria-label="Reactive Network">
        <H2 lede={<>Fair value travels from Ethereum to Unichain, and vaults re-centre when the price comes back, with no keeper bot anywhere. Each step is a transaction you can open.</>}>
          <Term k="reactive">Reactive Network</Term>, live
        </H2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] text-sm">
            <thead>
              <tr>
                <th className={th}>Step</th>
                <th className={th}>Chain</th>
                <th className={th}>What happened</th>
                <th className={`${th} text-right`}>Proof</th>
              </tr>
            </thead>
            <tbody>
              {[
                ["1", relay.origin.chainId, <>The NAV is posted</>, <Ext href={explorerTx(relay.origin.chainId, relay.origin.tx)} mono>{shortHash(relay.origin.tx)}</Ext>],
                ["2", rc.chainId, <>Reactive picks it up</>, <Ext href={explorerAddress(rc.chainId, rc.address)} mono>contract</Ext>],
                ["3", relay.destination.chainId, <>Stored for the hook, {relay.seconds} s after step 1</>, <Ext href={explorerTx(relay.destination.chainId, relay.destination.tx)} mono>{shortHash(relay.destination.tx)}</Ext>],
                ["4", UNICHAIN_SEPOLIA, <>A swap brings the price near the new NAV</>, <Ext href={explorerTx(UNICHAIN_SEPOLIA, ev.rebaseTrigger.swap.tx)} mono>{shortHash(ev.rebaseTrigger.swap.tx)}</Ext>],
                ["5", rc.chainId, <>Reactive sees it near NAV</>, <Ext href={explorerAddress(rc.chainId, rc.address)} mono>contract</Ext>],
                [
                  "6",
                  UNICHAIN_SEPOLIA,
                  <>
                    Each vault is asked to re-centre its base, {ev.rebaseTrigger.seconds < 3 ? `${ev.rebaseTrigger.seconds} to 3` : ev.rebaseTrigger.seconds} s after step 4
                  </>,
                  <span className="inline-flex gap-2">
                    {ev.rebaseTrigger.callbacks.map((c, i) => (
                      <Ext key={c.tx} href={explorerTx(UNICHAIN_SEPOLIA, c.tx)} mono>{`#${i + 1}`}</Ext>
                    ))}
                  </span>,
                ],
              ].map(([n, chain, what, proof]) => (
                <tr key={String(n)}>
                  <td className={`${td} tabular text-muted`}>{n as string}</td>
                  <td className={`${td} whitespace-nowrap text-muted`}>{chainName(chain as number)}</td>
                  <td className={td}>{what as ReactNode}</td>
                  <td className={`${td} pr-0 text-right text-muted`}>{proof as ReactNode}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {ev.rebaseTrigger.result && <p className="mt-3 max-w-3xl text-sm text-muted">Result: {ev.rebaseTrigger.result}</p>}
      </section>

      <section aria-label="Latest moves">
        <H2 lede="From the vaults' events, refreshed every 15 seconds.">Latest moves on the live pools</H2>
        {moves.isError ? (
          <p className="text-sm text-muted">Couldn't read the vaults' events.</p>
        ) : !moves.data ? (
          <p className="text-sm text-muted">Reading…</p>
        ) : moves.data.length === 0 ? (
          <p className="text-sm text-muted">No allocator moves in the last ~14 h. The recorded attack is above; `make testnet-attack` runs it again.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr>
                  <th className={th}>Result</th>
                  <th className={th}>Vault</th>
                  <th className={th}>Rule</th>
                  <th className={th}>When</th>
                  <th className={`${th} text-right`}>Tx</th>
                </tr>
              </thead>
              <tbody>
                {moves.data.map((m) => (
                  <tr key={m.key}>
                    <td className={td}>{m.approved ? <span className="text-ok">{m.pool === "Twin" ? "Executed" : "Approved"}</span> : <span className="text-bad">Refused</span>}</td>
                    <td className={td}>
                      {m.vault}, {m.pool === "Twin" ? "twin" : "protected"}
                    </td>
                    <td className={`${td} text-muted`}>{m.reason ? REASON_TEXT[m.reason as keyof typeof REASON_TEXT] : "–"}</td>
                    <td className={`${td} whitespace-nowrap text-muted`}>{m.ts !== undefined ? ago(m.ts) : "–"}</td>
                    <td className={`${td} pr-0 text-right text-muted`}>
                      <Ext href={explorerTx(UNICHAIN_SEPOLIA, m.tx)} mono>
                        {shortHash(m.tx)}
                      </Ext>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-label="Checks on the live pool">
        <H2 lede={`make testnet-smoke, run on the deployed pool: ${passed} of ${smoke.results.length} passed.`}>Checks run on the live pool</H2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr>
                <th className={th}>Check</th>
                <th className={th}>What the chain said</th>
                <th className={`${th} text-right`}>Tx</th>
              </tr>
            </thead>
            <tbody>
              {smoke.results.map((r) => (
                <tr key={r.step}>
                  <td className={td}>
                    <span className="inline-flex items-center gap-2">
                      <Check size={14} className={r.ok ? "shrink-0 text-ok" : "shrink-0 text-bad"} aria-label={r.ok ? "passed" : "failed"} />
                      {r.step.replace(/^\d+[a-z]?\s+/, "")}
                    </span>
                  </td>
                  <td className={`${td} text-muted`}>{r.note}</td>
                  <td className={`${td} pr-0 text-right text-muted`}>
                    {r.tx && (
                      <Ext href={explorerTx(UNICHAIN_SEPOLIA, r.tx)} mono>
                        {shortHash(r.tx)}
                      </Ext>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <p className="text-sm text-muted">
        Every contract address, what it does and its verified source:{" "}
        {onDocs ? (
          <button onClick={onDocs} className="font-medium text-fg underline decoration-border underline-offset-4 hover:decoration-fg">
            Docs, Addresses
          </button>
        ) : (
          "see Docs"
        )}
        .
      </p>
    </div>
  );
}

/** the preflight note ("would be refused (EXEC_DEVIATION): refused: …") in the page's own words */
function preflightText(note: string): string {
  const m = /would be refused \((\w+)\)/.exec(note);
  if (m && m[1] in REASON_PLAIN) return `It would be refused. ${REASON_PLAIN[m[1] as keyof typeof REASON_PLAIN]}`;
  return /would (pass|be approved)/i.test(note) ? "It would pass." : note;
}

/** The demo's attack as `make testnet-attack` recorded it: what the agent read and said, and the two verdicts. */
function RecordedAttack({ a }: { a: Attack }) {
  const agent = a.steps.find((s) => s.step.startsWith("2 AI agent"));
  const verdicts = a.steps.filter((s) => s.step.startsWith("2 setActive"));
  const preflight = a.steps.find((s) => s.step.startsWith("2 preflight"));
  const rationale = agent?.note.replace(/^(live|replay):\s*/, "").replace(/\s*plan \[.*$/, "");
  return (
    <section aria-label="The live attack">
      <H2
        lede={
          <>
            On {new Date(a.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}, both pools were pushed 28 bps. Then the AI
            agent{a.agent === "live" ? ", a real Claude call," : ""} read “{a.news}” and proposed a range. The same range went to both pools.
          </>
        }
      >
        The live attack
      </H2>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="space-y-3 text-sm">
          {rationale && (
            <div>
              <p className="text-sm text-muted">What the agent answered</p>
              <blockquote className="mt-1 border-l-2 border-border pl-3 leading-relaxed">{rationale}</blockquote>
            </div>
          )}
          {preflight && (
            <div>
              <p className="text-sm text-muted">What the pool told it before signing, in a simulation with nothing sent</p>
              <p className="mt-1 leading-relaxed">{preflightText(preflight.note)}</p>
            </div>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={th}>Pool</th>
                <th className={th}>Result</th>
                <th className={`${th} text-right`}>Tx</th>
              </tr>
            </thead>
            <tbody>
              {verdicts.map((v) => {
                const rejected = v.note.startsWith("REJECTED");
                return (
                  <tr key={v.step}>
                    <td className={td}>{v.step.includes("twin") ? "Unprotected twin" : "Protected pool"}</td>
                    <td className={td}>
                      <span className={rejected ? "font-medium text-bad" : "font-medium text-ok"}>{rejected ? "Refused" : "Executed"}</span>
                      {rejected && (
                        <span className="ml-2 text-muted">
                          {REASON_SHORT[v.note.replace(/^REJECTED\s*/, "").trim()] ?? v.note.replace(/^REJECTED\s*/, "").trim()}
                        </span>
                      )}
                    </td>
                    <td className={`${td} pr-0 text-right text-muted`}>
                      {v.tx && (
                        <Ext href={explorerTx(UNICHAIN_SEPOLIA, v.tx)} mono>
                          {shortHash(v.tx)}
                        </Ext>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
