/** Formatting helpers. All on-chain amounts arrive as decimal wei strings (18 decimals). */

export function toBig(v: string | bigint | number | undefined | null): bigint {
  if (v === undefined || v === null || v === "") return 0n;
  if (typeof v === "bigint") return v;
  if (typeof v === "number") return BigInt(Math.trunc(v));
  return BigInt(v);
}

/** wei -> decimal number (display only; never used for accounting). */
export function weiToNumber(v: string | bigint, decimals = 18): number {
  const b = toBig(v);
  const neg = b < 0n;
  const a = neg ? -b : b;
  const base = 10n ** BigInt(decimals);
  const whole = Number(a / base);
  const frac = Number(a % base) / Number(base);
  return (neg ? -1 : 1) * (whole + frac);
}

export function fmtUsd(n: number, decimals = 2): string {
  const sign = n < 0 ? "−" : "";
  return `${sign}$${Math.abs(n).toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

/** 1234.56 -> "+$1,234.56", -12 -> "−$12.00", 0 -> "$0.00" */
export function fmtUsdSignedNum(n: number): string {
  return `${n > 0 ? "+" : ""}${fmtUsd(n)}`;
}

/** wei string -> "+$1,234.56" / "−$12.00" (display only). */
export function fmtUsdSigned(v: string | bigint): string {
  return fmtUsdSignedNum(weiToNumber(v));
}

/** {WIDTH: 1, RATIO: 2} -> "WIDTH, RATIO ×2" */
export function reasonsOf(r: Partial<Record<string, number>>): string {
  return Object.entries(r)
    .filter(([, n]) => (n ?? 0) > 0)
    .map(([k, n]) => (n! > 1 ? `${k} ×${n}` : k))
    .join(", ");
}

export function fmtPct(n: number): string {
  return `${n.toLocaleString("en-US", { maximumFractionDigits: 1 })}%`;
}

export function shortAddr(a: string): string {
  return a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a;
}

export function shortHash(h: string): string {
  return h.length > 14 ? `${h.slice(0, 10)}…${h.slice(-6)}` : h;
}

/** NAV rate (asset per 1e18 yield token, wei string) -> "1.257536". */
export function fmtNav(rate: string): string {
  return weiToNumber(rate).toLocaleString("en-US", { minimumFractionDigits: 6, maximumFractionDigits: 6 });
}

const EXPLORERS: Record<number, string> = {
  1301: "https://sepolia.uniscan.xyz",
  11155111: "https://sepolia.etherscan.io",
  130: "https://uniscan.xyz",
  5318007: "https://lasna.reactscan.net",
};

export function explorerTx(chainId: number, hash: string): string | undefined {
  const base = EXPLORERS[chainId];
  return base ? `${base}/tx/${hash}` : undefined;
}

export function explorerAddress(chainId: number, address: string): string | undefined {
  const base = EXPLORERS[chainId];
  return base ? `${base}/address/${address}` : undefined;
}

/** Sourcify's file view of a verified contract */
export const sourcifyUrl = (chainId: number, address: string): string => `https://repo.sourcify.dev/${chainId}/${address}`;

export function chainName(chainId: number): string {
  if (chainId === 1) return "local mainnet fork (chain id 1)";
  if (chainId === 1301) return "Unichain Sepolia";
  if (chainId === 11155111) return "Ethereum Sepolia";
  if (chainId === 5318007) return "Reactive Lasna";
  if (chainId === 31337) return "local anvil";
  return `chain ${chainId}`;
}
