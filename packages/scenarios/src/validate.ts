import type { Recording } from "@substrate/adherence";

/** Problems that make a recording not replayable offline (empty list = fine). */
export function validateRecording(rec: Recording): string[] {
  const problems: string[] = [];
  if (rec.version !== 1) problems.push(`unknown recording version ${rec.version}`);
  if (!rec.frames.length) problems.push("no frames");
  if (!rec.logs.length) problems.push("no logs");
  const blocks = new Set(rec.blocks.map((b) => b.number));
  for (const l of rec.logs) if (!blocks.has(l.blockNumber)) problems.push(`missing timestamp for block ${l.blockNumber}`);
  for (let i = 1; i < rec.frames.length; i++) {
    if (BigInt(rec.frames[i].blockNumber) < BigInt(rec.frames[i - 1].blockNumber)) problems.push(`frames out of order at ${i}`);
  }
  const vaults = new Set(rec.meta.allocators.flatMap((a) => [a.enforceVault.toLowerCase(), a.shadowVault.toLowerCase()]));
  for (const f of rec.frames) {
    for (const h of f.vaults) if (!vaults.has(h.vault.toLowerCase())) problems.push(`frame ${f.step}: unknown vault ${h.vault}`);
  }
  return [...new Set(problems)];
}
