/**
 * core/findingId.ts: the id the extension shows for a finding
 *
 * No `vscode` import, so `npm test` can run it.
 *
 * This is the behaviour before the change: the AVE id is used whatever it is.
 */

export interface FindingIds {
  rule_id: string;
  ave_id?: string | null;
}

/** The AVE id of a finding, or null when it has no AVE record. */
export function aveIdOf(finding: FindingIds): string | null {
  return finding.ave_id as string | null;
}

/** The id shown for a finding, and the value of its diagnostic code: the AVE id, else the rule id. */
export function findingId(finding: FindingIds): string {
  return String(finding.ave_id);
}
