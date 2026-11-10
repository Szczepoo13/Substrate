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
  out.push("rank  allocator          pnl($)  markout($)  in-band  accepted  rejected (by reason)");
  r.leaderboard.forEach((k, i) => {
    const rej = Object.entries(k.rejections)
      .map(([n, c]) => `${n}:${c}`)
      .join(" ");
    out.push(
      `${String(i + 1).padEnd(5)} ${k.label.padEnd(14)} ${fmtWei(k.pnl).padStart(11)} ${fmtWei(k.settledMarkout).padStart(10)}  ${String(k.timeInBandPct).padStart(5)}%  ${String(k.accepted).padStart(6)}    ${k.rejectionsTotal} ${rej}`,
    );
  });
  out.push("");
  out.push(`$ BLOCKED: $${r.blocked.totalUsd.toFixed(2)}  (per rejected move: dENFORCE - dSHADOW, calm price to calm price)`);
  for (const i of r.blocked.incidents) {
    out.push(
      `  ${i.kind === "manipulation" ? "*" : " "} ${i.label.padEnd(14)} ${i.reason.padEnd(15)} blk ${i.rejectedAtBlock}  window ${i.startBlock}..${i.endBlock}  $${i.savedUsd.toFixed(2)}`,
    );
  }
  out.push(`  (* = manipulation, counted in $ blocked)  policy rules cost: $${r.blocked.policyCostUsd.toFixed(2)}`);
  out.push(
    `  whole run PnL(ENFORCE) - PnL(SHADOW): $${r.blocked.netRunDifferenceUsd.toFixed(2)} (includes fees SHADOW earned on blocked moves)`,
  );
  out.push("");
  out.push(`verdicts: ${r.verdicts.length} (${r.verdicts.filter((v) => !v.approved).length} rejected / would-reject)`);
  return out.join("\n");
}
