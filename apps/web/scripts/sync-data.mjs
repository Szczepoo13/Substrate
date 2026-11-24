// Copies the recorded run and local deployment addresses into public/ (if they exist).
// Replay mode fetches /recordings/demo.json; live mode fetches /deployments/local.json.
import { copyFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../..");
const pub = resolve(here, "../public");

function copy(src, dst) {
  if (!existsSync(src)) return false;
  mkdirSync(dirname(dst), { recursive: true });
  copyFileSync(src, dst);
  console.log(`[sync] ${src} -> ${dst}`);
  return true;
}

const recDir = join(root, "packages/scenarios/recordings");
let n = 0;
if (existsSync(recDir)) {
  for (const f of readdirSync(recDir)) if (f.endsWith(".json")) n += copy(join(recDir, f), join(pub, "recordings", f)) ? 1 : 0;
}
if (!n) console.log("[sync] no recordings yet: the app falls back to the synthetic dev fixture");
copy(join(root, "contracts/deployments/local.json"), join(pub, "deployments/local.json"));
// study A: the attack swept on the real bytecode (contracts/test/unit/Sweep.t.sol, SWEEP=1)
// the same sweep on vaults 5, 25 and 50 times bigger, measured (SweepX5Test, SweepX25Test, SweepX50Test)
for (const f of ["sweep.json", "sweep-x5.json", "sweep-x25.json", "sweep-x50.json"]) copy(join(root, "contracts/deployments", f), join(pub, "data", f));
copy(join(root, "packages/adherence/data/backtest-wsteth.json"), join(pub, "data/backtest-wsteth.json"));
// study C: 200 random scenes (contracts/test/unit/Seeds.t.sol, SEEDS=1); the prompt-injection study (scripts/injection.ts)
copy(join(root, "contracts/deployments/seeds.json"), join(pub, "data/seeds.json"));
copy(join(root, "packages/agent/data/injection.json"), join(pub, "data/injection.json"));
// Mandate Replay: a real pool's most active LPs through the hook's rules (packages/adherence/src/lp-replay.ts)
for (const f of ["lp-replay-wsteth.json", "lp-replay-wsteth-exec1-intra1.json"]) copy(join(root, "packages/adherence/data", f), join(pub, "data", f));
// a real exploit replayed (packages/adherence/src/incident-replay.ts, make incidents)
for (const f of ["gamma-gdai-dai", "gamma-camelot-usdt-usdce", "gamma-ramses-usdc-usdce", "gamma-camelot-wsteth-weth", "gamma-camelot-wsteth-weth-market", "arrakis-syrupusdc-usdc-v4"])
  copy(join(root, "packages/adherence/data/incidents", `${f}.json`), join(pub, "data/incidents", `${f}.json`));
// the mandate builder: the replays' event streams, rerun in the page with the visitor's rules (src/builder-input.ts)
for (const f of ["lp-replay-wsteth", "gamma-gdai-dai", "gamma-camelot-usdt-usdce", "gamma-ramses-usdc-usdce", "gamma-camelot-wsteth-weth"])
  copy(join(root, "packages/adherence/data/builder", `${f}.json`), join(pub, "data/builder", `${f}.json`));
// the playground's world (contracts/test/unit/Playground.t.sol, PLAYGROUND_DUMP=1): the real bytecode + storage
for (const f of ["playground-world.json", "playground-state.json"]) copy(join(root, "contracts/deployments", f), join(pub, "playground", f));
// the live testnet deploy and its evidence (committed), for the "On testnet" tab
for (const f of ["unichain-sepolia.json", "sepolia.json", "reactive.json", "reactive-live.json", "unichain-sepolia-smoke.json", "unichain-sepolia-attack.json"])
  copy(join(root, "contracts/deployments", f), join(pub, "deployments", f));
