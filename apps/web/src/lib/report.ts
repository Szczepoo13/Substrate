/**
 * The dashboard uses the SAME computeReport as the CLI (@substrate/adherence), so every number on the page matches
 * `pnpm --filter @substrate/adherence cli`.
 */
export { computeReport } from "@substrate/adherence";

export const REPORT_SOURCE = "@substrate/adherence computeReport (same as the CLI)";
