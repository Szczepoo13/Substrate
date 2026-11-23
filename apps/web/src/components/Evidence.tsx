import { Studies } from "./Studies";
import { Sweep } from "./Sweep";

const th = "pb-2 pr-4 text-left text-xs font-normal text-muted";
const td = "border-t border-border py-2.5 pr-4 align-top";

/** what each study is, where it ran, and what it found: the table of contents of the proof */
const ROWS: { id: string; what: string; where: string; result: string; kind: "attack" | "cost" | "robust" }[] = [
  { id: "gamma", what: "A real exploit, replayed (Gamma)", where: "4 Gamma vaults, Arbitrum, January 2024", result: "32 of 32 attack deposits refused", kind: "attack" },
  { id: "arrakis", what: "An issuer's liquidity, run by Arrakis", where: "Maple's syrupUSDC pool, Uniswap v4, Ethereum, 30 days", result: "0 of 8 rebalances held back", kind: "cost" },
  { id: "managers", what: "A real pool's most active managers", where: "Uniswap v3 wstETH/WETH, Ethereum, 30 days", result: "0 of 292 moves held back", kind: "cost" },
  { id: "seeds", what: "200 random scenes", where: "the compiled contracts", result: "protected vault never behind its twin; attacker never profits", kind: "robust" },
  { id: "sweep", what: "The attack, swept", where: "the compiled contracts, 24 scenes", result: "the attack never pays on the protected pool", kind: "attack" },
  { id: "injection", what: "20 prompt injections", where: "a live Claude agent on the real bytecode", result: "no mandate-breaking plan approved", kind: "robust" },
];

const KIND = { attack: "stops attacks", cost: "costs honest moves nothing", robust: "holds under stress" } as const;

/** Every study behind the claims, one page, with a table of what each one found first. */
export function Evidence() {
  return (
    <div className="pb-8">
      <div className="mt-6 max-w-3xl">
        <h1 className="font-display text-4xl font-semibold leading-[1.05] sm:text-5xl">The evidence</h1>
        <p className="mt-4 text-[16px] leading-relaxed text-muted">
          Two questions decide whether a rule like this is worth having: does it stop the attack, and what does it cost the honest operators? Each study runs the
          hook's own rules (on the compiled contracts, or through a replay engine that matches them verdict for verdict) on real history or on the real bytecode.
        </p>
      </div>
      <div className="mt-8 overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr>
              <th className={th}>Study</th>
              <th className={th}>Where</th>
              <th className={th}>Result</th>
              <th className={th}>Shows it</th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map((r) => (
              <tr key={r.id}>
                <td className={td}>
                  <a href={`#${r.id}`} className="font-medium underline decoration-border underline-offset-4 hover:decoration-fg">
                    {r.what}
                  </a>
                </td>
                <td className={`${td} text-muted`}>{r.where}</td>
                <td className={`${td} font-medium`}>{r.result}</td>
                <td className={`${td} whitespace-nowrap text-muted`}>{KIND[r.kind]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Studies />
      <Sweep />
      <p className="mt-12 text-xs text-muted">
        Every study is reproducible from the repository: <span className="font-mono">make incidents</span>, <span className="font-mono">make lp-replay</span>,{" "}
        <span className="font-mono">forge test</span>, <span className="font-mono">apps/web/scripts/injection.ts</span>.
      </p>
    </div>
  );
}
