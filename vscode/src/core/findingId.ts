/**
 * core/findingId.ts: the id the extension shows for a finding
 *
 * No `vscode` import, so `npm test` can run it.
 *
 * A rule has an `ave_id` "if a record exists, else None" (scanner 1.5.0). Four rules of 1.5.0 have
 * none, and their findings print `"ave_id": null`. A finding with no AVE id is shown by its rule id:
 * no `AVE:` line, no link to a record, and the rule id as the code of the diagnostic.
 *
 * The YARA engine reports some findings with `"line": null`. Such a finding is in the whole file: it is
 * shown at the first line, it has no "Ignore this line", and no text says "line null".
 */

export interface FindingIds {
  rule_id: string;
  ave_id?: string | null;
}

/** The AVE id of a finding, or null when it has no AVE record. A blank id counts as none. */
export function aveIdOf(finding: FindingIds): string | null {
  const id = finding.ave_id;
  return typeof id === "string" && id.trim() !== "" ? id.trim() : null;
}

/** The id shown for a finding, and the value of its diagnostic code: the AVE id, else the rule id. */
export function findingId(finding: FindingIds): string {
  return aveIdOf(finding) ?? finding.rule_id;
}

/** Whether the scanner gave the finding a line. The YARA engine reports some findings with `line` null. */
export function hasLine(finding: { line?: number | null }): boolean {
  return typeof finding.line === "number" && Number.isFinite(finding.line);
}

/** Where a finding is, for a person: "line 12", or "this file" when it has no line. */
export function placeOf(finding: { line?: number | null }): string {
  return hasLine(finding) ? `line ${finding.line}` : "this file";
}

/** The rule and the line, as "rule:12", or the rule alone when the finding has no line. */
export function refOf(finding: { rule_id: string; line?: number | null }): string {
  return hasLine(finding) ? `${finding.rule_id}:${finding.line}` : finding.rule_id;
}

/** True when two lines are the same: a missing line and null are the same, as in .bawbel-suppress.json. */
export function sameLine(a: number | null | undefined, b: number | null | undefined): boolean {
  return (a ?? null) === (b ?? null);
}
