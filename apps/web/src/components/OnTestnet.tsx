import { useQuery } from "@tanstack/react-query";
import { ArrowRight, ArrowUpRight, Check } from "lucide-react";
import type { ReactNode } from "react";
import { createPublicClient, decodeEventLog, defineChain, http, type Address, type Hex } from "viem";
import { mandateVaultAbi, reactiveNavOracleAbi } from "@substrate/abi";
import { REASONS } from "@adh/types.ts";
import { REASON_TEXT } from "@/lib/constants";
import { chainName, explorerAddress, explorerTx, fmtNav, shortAddr, shortHash, sourcifyUrl } from "@/lib/format";

const UNICHAIN_SEPOLIA = 1301;
const RPC = import.meta.env.VITE_UNICHAIN_SEPOLIA_RPC ?? "https://unichain-sepolia-rpc.publicnode.com";

interface Deployed {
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
  const logs = await client.getLogs({ address: vaults, fromBlock: bn > LOOKBACK ? bn - LOOKBACK : 0n, toBlock: bn });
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
interface Evidence {
  reactiveContract: { chainId: number; address: Address };
  navRelay: {
    origin: { chainId: number; contract: Address; tx: string };
    destination: { chainId: number; contract: Address; tx: string };
    seconds: number;
  };
  rebaseTrigger: { swap: { tx: string }; callbacks: { vault: string; tx: string }[]; seconds: number };
}
interface Smoke {
  results: { step: string; tx?: string; ok: boolean; note: string }[];
}
interface Bundle {
  d: Deployed;
  ev: Evidence;
  smoke: Smoke;
  beacon: Address;
}

async function json<T>(name: string): Promise<T> {
  const r = await fetch(`${import.meta.env.BASE_URL}deployments/${name}`, { cache: "no-store" });
  if (!r.ok) throw new Error(`${name}: ${r.status}`);
  return (await r.json()) as T;
}

const client = createPublicClient({
  chain: defineChain({ id: UNICHAIN_SEPOLIA, name: "Unichain Sepolia", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } }),
  transport: http(RPC),
});

function ago(sec: number): string {
  const s = Math.max(0, Math.round(Date.now() / 1000 - sec));
  if (s < 90) return `${s} s ago`;
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 129600) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

function Ext({ href, children, mono }: { href?: string; children: ReactNode; mono?: boolean }) {
  if (!href) return <span className={mono ? "font-mono text-xs" : undefined}>{children}</span>;
  return (
    <a href={href} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-0.5 underline-offset-2 transition-colors duration-150 hover:text-fg hover:underline ${mono ? "font-mono text-xs" : ""}`}>
      {children}
      <ArrowUpRight size={12} className="shrink-0" />
    </a>
  );
}

function Hop({ chain, label, href }: { chain: number; label: string; href?: string }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-muted">{chainName(chain)}</div>
      <div className="mt-0.5 text-sm">
        <Ext href={href}>{label}</Ext>
      </div>
    </div>
  );
}

/** The real deployment: what's on chain right now, and the transactions that prove each flow ran. */
export function OnTestnet() {
  const files = useQuery({
    queryKey: ["testnet-files"],
    staleTime: Infinity,
    queryFn: async (): Promise<Bundle> => {
      const [d, ev, smoke, origin] = await Promise.all([
        json<Deployed>("unichain-sepolia.json"),
        json<Evidence>("reactive-live.json"),
        json<Smoke>("unichain-sepolia-smoke.json"),
        json<{ navBeacon: Address }>("sepolia.json"),
      ]);
      return { d, ev, smoke, beacon: origin.navBeacon };
    },
  });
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
  const { d, ev, smoke, beacon } = files.data;
  const rc = ev.reactiveContract;
  const passed = smoke.results.filter((r) => r.ok).length;

  const contracts: [string, number, Address][] = [
    ["Hook, protected pool", UNICHAIN_SEPOLIA, d.enforceHook],
    ["Hook, shadow twin", UNICHAIN_SEPOLIA, d.shadowHook],
    ["Pool factory", UNICHAIN_SEPOLIA, d.factory],
    ["Vault implementation", UNICHAIN_SEPOLIA, d.vaultImpl],
    ["NAV oracle (Reactive receiver)", UNICHAIN_SEPOLIA, d.oracle],
    ["Rebase trigger (Reactive receiver)", UNICHAIN_SEPOLIA, d.rebaseTrigger],
    ["SubstrateReactive", rc.chainId, rc.address],
    ["NAV beacon", 11155111, beacon],
  ];

  return (
    <div className="space-y-10">
      {/* live read from the chain */}
      <div>
        <p className="flex items-center gap-2 text-xs text-muted">
          <span className={`h-2 w-2 rounded-full ${nav.data ? "bg-ok" : nav.isError ? "bg-bad" : "bg-muted"}`} aria-hidden />
          {nav.data ? "Read from Unichain Sepolia just now" : nav.isError ? "Couldn't reach Unichain Sepolia" : "Reading Unichain Sepolia…"}
        </p>
        <p className="font-display mt-2 text-2xl font-semibold">
          NAV {nav.data ? fmtNav(nav.data.rate) : "…"} <span className="text-base font-medium text-muted">USDe per sUSDe</span>
        </p>
        <p className="mt-1 text-sm text-muted">
          {nav.data ? `Set by Reactive Network ${ago(nav.data.last)}, from Ethereum Sepolia.` : " "}{" "}
          <Ext href={explorerAddress(UNICHAIN_SEPOLIA, d.oracle)}>oracle</Ext>
        </p>
      </div>

      {/* the latest allocator moves on the live pools: `make testnet-attack` shows up here within seconds */}
      <div>
        <p className="text-sm font-medium">
          Latest moves on the live pools <span className="ml-1 font-normal text-muted">from the vaults' events, refreshed every 15 s</span>
        </p>
        {moves.isError ? (
          <p className="mt-2 text-sm text-muted">Couldn't read the vaults' events.</p>
        ) : !moves.data ? (
          <p className="mt-2 text-sm text-muted">Reading…</p>
        ) : moves.data.length === 0 ? (
          <p className="mt-2 text-sm text-muted">No allocator moves in the last ~14 h. `make testnet-attack` runs the demo's attack on these pools.</p>
        ) : (
          <ul className="mt-2 text-sm">
            {moves.data.map((m) => (
              <li key={m.key} className="flex items-center justify-between gap-4 border-t border-border py-2 first:border-0">
                <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                  {m.approved ? (
                    <span className="text-ok">{m.pool === "Twin" ? "Executed" : "Approved"}</span>
                  ) : (
                    <span className="text-bad">Rejected</span>
                  )}
                  <span>
                    {m.vault}, {m.pool.toLowerCase()} pool
                  </span>
                  {m.reason && (
                    <span className="text-muted">
                      <span className="font-mono text-xs">{m.reason}</span>
                      <span className="hidden sm:inline">: {REASON_TEXT[m.reason as keyof typeof REASON_TEXT]}</span>
                    </span>
                  )}
                </span>
                <span className="flex shrink-0 items-center gap-3 text-xs text-muted">
                  {m.ts !== undefined && <span className="hidden sm:inline">{ago(m.ts)}</span>}
                  <Ext href={explorerTx(UNICHAIN_SEPOLIA, m.tx)} mono>
                    {shortHash(m.tx)}
                  </Ext>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* the two Reactive flows, with the transactions that prove them */}
      <div className="space-y-6">
        <div>
          <p className="text-sm font-medium">
            NAV relay <span className="ml-1 font-normal text-muted">{ev.navRelay.seconds} s across three chains</span>
          </p>
          <div className="mt-3 flex flex-col gap-2 sm:grid sm:grid-cols-[1fr_auto_1fr_auto_1fr] sm:items-center sm:gap-3">
            <Hop chain={ev.navRelay.origin.chainId} label="NavPosted" href={explorerTx(ev.navRelay.origin.chainId, ev.navRelay.origin.tx)} />
            <ArrowRight size={14} className="ml-1 rotate-90 text-muted sm:ml-0 sm:rotate-0" aria-hidden />
            <Hop chain={rc.chainId} label="react()" href={explorerAddress(rc.chainId, rc.address)} />
            <ArrowRight size={14} className="ml-1 rotate-90 text-muted sm:ml-0 sm:rotate-0" aria-hidden />
            <Hop chain={ev.navRelay.destination.chainId} label="NavCheckpoint" href={explorerTx(ev.navRelay.destination.chainId, ev.navRelay.destination.tx)} />
          </div>
        </div>
        <div>
          <p className="text-sm font-medium">
            Rebase trigger <span className="ml-1 font-normal text-muted">{ev.rebaseTrigger.seconds} s from swap to callback</span>
          </p>
          <div className="mt-3 flex flex-col gap-2 sm:grid sm:grid-cols-[1fr_auto_1fr_auto_1fr] sm:items-center sm:gap-3">
            <Hop chain={UNICHAIN_SEPOLIA} label="Swap at NAV" href={explorerTx(UNICHAIN_SEPOLIA, ev.rebaseTrigger.swap.tx)} />
            <ArrowRight size={14} className="ml-1 rotate-90 text-muted sm:ml-0 sm:rotate-0" aria-hidden />
            <Hop chain={rc.chainId} label="react()" href={explorerAddress(rc.chainId, rc.address)} />
            <ArrowRight size={14} className="ml-1 rotate-90 text-muted sm:ml-0 sm:rotate-0" aria-hidden />
            <div className="min-w-0">
              <div className="text-xs text-muted">{chainName(UNICHAIN_SEPOLIA)}</div>
              <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2 text-sm">
                <span>RebaseTrigger ×{ev.rebaseTrigger.callbacks.length}</span>
                {ev.rebaseTrigger.callbacks.map((c, i) => (
                  <span key={c.tx} className="text-xs text-muted">
                    <Ext href={explorerTx(UNICHAIN_SEPOLIA, c.tx)}>{`#${i + 1}`}</Ext>
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* the smoke test on the live pool */}
      <div>
        <p className="text-sm font-medium">
          Smoke test on the live pool <span className="ml-1 font-normal text-muted">{passed} of {smoke.results.length} passed</span>
        </p>
        <ul className="mt-2 text-sm">
          {smoke.results.map((r) => (
            <li key={r.step} className="flex items-center justify-between gap-4 border-t border-border py-2 first:border-0">
              <span className="flex min-w-0 items-center gap-2">
                <Check size={14} className={r.ok ? "shrink-0 text-ok" : "shrink-0 text-bad"} aria-label={r.ok ? "passed" : "failed"} />
                <span className="truncate">{r.step.replace(/^\d+[a-z]?\s+/, "")}</span>
                <span className="hidden truncate text-muted sm:inline">{r.note}</span>
              </span>
              {r.tx && (
                <Ext href={explorerTx(UNICHAIN_SEPOLIA, r.tx)} mono>
                  {shortHash(r.tx)}
                </Ext>
              )}
            </li>
          ))}
        </ul>
      </div>

      {/* every contract, source-verified */}
      <div>
        <p className="text-sm font-medium">
          Contracts <span className="ml-1 font-normal text-muted">source-verified on Sourcify</span>
        </p>
        <ul className="mt-2 text-sm">
          {contracts.map(([label, chain, addr]) => (
            <li key={addr} className="flex items-center justify-between gap-4 border-t border-border py-2 first:border-0">
              <span className="min-w-0 truncate">
                {label} <span className="hidden text-muted sm:inline">· {chainName(chain)}</span>
              </span>
              <span className="flex shrink-0 items-center gap-3 text-muted">
                <Ext href={explorerAddress(chain, addr)} mono>
                  {shortAddr(addr)}
                </Ext>
                <Ext href={sourcifyUrl(chain, addr)}>source</Ext>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
