import { readFileSync } from "node:fs";
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  defineChain,
  http,
  keccak256,
  encodeAbiParameters,
  numberToHex,
  type Address,
  type Hex,
  type PublicClient,
  type TestClient,
  type WalletClient,
  type Account,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

export const RPC = process.env.RPC_URL ?? "http://127.0.0.1:8545";

/** anvil fork keeps chain id 1 (SPEC §3), so viem needs a custom chain pointing at the local node. */
export const forkChain = defineChain({
  id: Number(process.env.CHAIN_ID ?? 1),
  name: "substrate-fork",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
});

/** anvil default keys (local fork only). */
const KEYS: Hex[] = [
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80", // 0 deployer / curator / owner
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d", // 1 range bot
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a", // 2 AI agent
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6", // 3 greedy MM
  "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a", // 4 arb bot / noise trader
  "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba", // 5 attacker
];

export const accounts = {
  owner: privateKeyToAccount(KEYS[0]),
  bot: privateKeyToAccount(KEYS[1]),
  agent: privateKeyToAccount(KEYS[2]),
  greedy: privateKeyToAccount(KEYS[3]),
  arb: privateKeyToAccount(KEYS[4]),
  attacker: privateKeyToAccount(KEYS[5]),
};

export interface Deployments {
  chainId: number;
  poolManager: Address;
  factory: Address;
  enforceHook: Address;
  shadowHook: Address;
  vaultImpl: Address;
  oracle: Address;
  swapHelper: Address;
  usde: Address;
  susde: Address;
  deployer: Address;
  /** testnet deployments only (DeployTestnet.s.sol) */
  rebaseTrigger?: Address;
  callbackProxy?: Address;
  /** SubstrateReactive's address on Lasna, which the receivers accept callbacks from (testnet deploys) */
  reactiveSender?: Address;
  setup: {
    enforcePoolId: Hex;
    shadowPoolId: Hex;
    allocators: Address[];
    enforceVaults: Address[];
    shadowVaults: Address[];
  };
  reactive?: { navBeacon?: Address; reactiveOracle?: Address; rebaseTrigger?: Address; callbackProxy?: Address };
}

export function loadDeployments(path?: string): Deployments {
  const p = path ?? process.env.DEPLOYMENTS ?? new URL("../../../contracts/deployments/local.json", import.meta.url).pathname;
  return JSON.parse(readFileSync(p, "utf8"));
}

export interface Ctx {
  pub: PublicClient;
  test: TestClient;
  wallet: (a: Account) => WalletClient;
  d: Deployments;
}

export function makeCtx(d = loadDeployments()): Ctx {
  const transport = http(RPC, { timeout: 120_000 });
  const pub = createPublicClient({ chain: forkChain, transport }) as PublicClient;
  const test = createTestClient({ chain: forkChain, mode: "anvil", transport });
  const wallets = new Map<string, WalletClient>();
  const wallet = (a: Account) => {
    let w = wallets.get(a.address);
    if (!w) {
      w = createWalletClient({ chain: forkChain, transport, account: a });
      wallets.set(a.address, w);
    }
    return w;
  };
  return { pub, test, wallet, d };
}

/** ERC20 balance slots on the mainnet fork (probed: USDe = 2, sUSDe = 4). */
const BALANCE_SLOTS: Record<string, bigint> = {
  "0x4c9edd5852cd905f086c759e8383e09bff1e68b3": 2n,
  "0x9d39a5de30e57443bff2a8307a4256c8797a3497": 4n,
};

/** Sets an ERC20 balance via anvil_setStorageAt (fork funding without touching NAV). */
export async function setBalance(ctx: Ctx, token: Address, holder: Address, amount: bigint) {
  const slot = BALANCE_SLOTS[token.toLowerCase()];
  if (slot === undefined) throw new Error(`unknown balance slot for ${token}`);
  const key = keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [holder, slot]));
  await ctx.test.setStorageAt({ address: token, index: key, value: numberToHex(amount, { size: 32 }) });
}
