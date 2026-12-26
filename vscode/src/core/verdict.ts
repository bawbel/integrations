/**
 * core/verdict.ts: what the status bar says about a scan result
 *
 * No `vscode` import, so `npm test` can run it.
 *
 * This version holds the rule the extension has today, behind the interface the tests use:
 * one number decides. A file with a finding to count is "findings", and anything else is
 * "nofindings", shown as "clean". The tests for the new states fail on it.
 */

import * as path from "path";
import {
  BawbelFileResult,
  StatusState,
  VerdictState,
} from "./types";

export interface Verdict {
  state:    VerdictState;
  findings: number;      // findings to show: not suppressed, not ignored in the editor
  detail:   string[];    // lines for the tooltip
}

/** What the CLI did for one scan request, as far as the verdict needs it. */
export interface ScanOutcome {
  target:          string;
  exitCode:        number;
  parseError:      string | null;
  firstOutputLine: string;
  firstStderrLine: string;
}

export interface View {
  text:       string;
  tooltip:    string;
  background: "none" | "warning" | "error";
}

export interface Status {
  state:  StatusState;
  count:  number;
  detail: string[];
}

export interface StatusOptions {
  watching: boolean;
  cliFound: boolean;
}

export function verdictOf(result: BawbelFileResult, activeFindings: number): Verdict {
  void result;
  return { state: activeFindings > 0 ? "findings" : "nofindings", findings: activeFindings, detail: [] };
}

export function viewOf(state: StatusState, count: number, detail: string[]): View {
  const tooltip = [...detail, "Click to scan current file"].join("\n");
  switch (state) {
    case "findings":   return { text: `$(warning) Bawbel: ${count} finding(s)`, tooltip, background: "warning" };
    case "error":      return { text: "$(error) Bawbel: error", tooltip, background: "error" };
    case "scanning":   return { text: "$(loading~spin) Bawbel: scanning…", tooltip, background: "none" };
    case "installing": return { text: "$(loading~spin) Bawbel: installing…", tooltip, background: "none" };
    case "watching":   return { text: "$(eye) Bawbel: watching", tooltip, background: "none" };
    default:           return { text: "$(shield) Bawbel: ✓ clean", tooltip, background: "none" };
  }
}

export function summaryLine(result: BawbelFileResult): string {
  const n    = result.findings?.length ?? 0;
  const name = result.file_path.split("/").pop() ?? result.file_path;
  return n === 0
    ? `  ✓ ${name}: clean (${result.scan_time_ms}ms)`
    : `  ✗ ${name}: ${n} finding(s) (${result.scan_time_ms}ms)`;
}

export class ResultStore {
  private results = new Map<string, BawbelFileResult>();

  record(_target: string, results: BawbelFileResult[], _outcome: ScanOutcome): void {
    this.recordResults(results);
  }

  recordResults(results: BawbelFileResult[]): void {
    for (const r of results) { this.results.set(path.resolve(r.file_path), r); }
  }

  verdictForFile(filePath: string, activeFindings: number): Verdict | null {
    const result = this.results.get(path.resolve(filePath));
    return result ? verdictOf(result, activeFindings) : null;
  }

  statusFor(
    _filePath:     string | undefined,
    activeCountOf: (filePath: string) => number,
    options:       StatusOptions
  ): Status {
    let total = 0;
    for (const r of this.results.values()) { total += activeCountOf(r.file_path); }
    if (total > 0)         { return { state: "findings", count: total, detail: [] }; }
    if (options.watching)  { return { state: "watching", count: 0, detail: [] }; }
    return { state: "nofindings", count: 0, detail: [] };
  }
}
