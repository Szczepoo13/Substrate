import type { Report } from "./report-types.ts";

/** wei -> decimal string with `d` decimals (truncated). */
export function fmtWei(wei: string | bigint, d = 4): string {
  const v = typeof wei === "bigint" ? wei : BigInt(wei);
  const neg = v < 0n;
  const a = neg ? -v : v;
  const s = `${a / 10n ** 18n}.${(a % 10n ** 18n).toString().padStart(18, "0").slice(0, d)}`;
  return (neg ? "-" : "") + s;
}

export function formatReport(r: Report): string {
  const out: string[] = [];
  out.push("LEADERBOARD (ENFORCE pool)");
  out.push("rank  allocator       pnl(sUSDe)    markout   in-band  accepted  rejected (by reason)");
  r.leaderboard.forEach((k, i) => {
    const rej = Object.entries(k.rejections)
      .map(([n, c]) => `${n}:${c}`)
      .join(" ");
    out.push(
      `${String(i + 1).padEnd(5)} ${k.label.padEnd(14)} ${fmtWei(k.pnl).padStart(11)} ${fmtWei(k.settledMarkout).padStart(10)}  ${String(k.timeInBandPct).padStart(5)}%  ${String(k.accepted).padStart(6)}    ${k.rejectionsTotal} ${rej}`,
    );
  });
  out.push("");
  out.push(
    `$ BLOCKED: $${r.blocked.totalUsd.toFixed(2)}  (${fmtWei(r.blocked.totalToken1Wei)} sUSDe = ENFORCE - SHADOW, same script, same start)`,
  );
  for (const p of r.blocked.perAllocator) out.push(`  ${p.label.padEnd(14)} $${p.savedUsd.toFixed(2)}`);
  out.push("");
  out.push(`verdicts: ${r.verdicts.length} (${r.verdicts.filter((v) => !v.approved).length} rejected / would-reject)`);
  return out.join("\n");
}
