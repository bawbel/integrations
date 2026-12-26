/**
 * core/verdict.ts: what the status bar says about a scan result
 *
 * No `vscode` import, so `npm test` can run it.
 *
 * The rule: the status bar never says "no findings" for a file that was not scanned, that failed
 * to scan, or that the scanner recommends REVIEW or BLOCK for. It shows what the scanner said,
 * and the tooltip gives the reason.
 *
 * States, from the least to the most serious (the order used when many files are summed up):
 *   notscanned  no result for it
 *   nothing     the scanner found no file it can scan in the target, such as an empty folder
 *   nofindings  ALLOW, or a scanner older than 1.4.0 that printed no recommendation and no findings
 *   findings    a scanner that printed no recommendation, and findings to show
 *   review      the scanner recommends REVIEW, or printed a recommendation this code does not know,
 *               or said ALLOW and listed findings anyway
 *   error       the scan failed: has_error, no JSON, no output, a non-zero exit
 *   block       the scanner recommends BLOCK
 *
 * CONTRIBUTING: ALLOW says what the engines that ran found, and no more. Keep it that way in text.
 * A new state is added to VerdictState in core/types.ts, then to RANK and viewOf() here.
 */

import { isSameOrBelow, normalize } from "./paths";
import {
  BawbelFileResult,
  StatusState,
  VerdictState,
} from "./types";

// ── Types ─────────────────────────────────────────────────────────────────────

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

// ── Text from the scanner ─────────────────────────────────────────────────────

const MAX_TEXT = 200;
const MAX_LISTED = 8;

// Control characters, line and paragraph separators, and the bidirectional controls that can make
// text read in another order.
const NOT_PRINTABLE = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/** One printable line, cut short. Everything the scanner prints goes through here before it is shown. */
export function printable(text: string, max: number = MAX_TEXT): string {
  const line = text.replace(NOT_PRINTABLE, " ").replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

function listed(items: string[]): string {
  const shown = items.slice(0, MAX_LISTED).join(", ");
  return items.length > MAX_LISTED ? `${shown}, and ${items.length - MAX_LISTED} more` : shown;
}

// ── One result ────────────────────────────────────────────────────────────────

const SEVERITY_ORDER = ["CRITICAL", "HIGH", "MEDIUM", "LOW"];

function highest(severities: Array<string | undefined>): string | null {
  const found = severities
    .map(s => String(s ?? "").toUpperCase())
    .filter(s => SEVERITY_ORDER.includes(s));
  return SEVERITY_ORDER.find(s => found.includes(s)) ?? null;
}

function countLines(result: BawbelFileResult, activeFindings: number): string[] {
  const lines: string[] = [];
  const total = result.findings?.length ?? 0;
  const flows = result.toxic_flows ?? [];
  if (total > 0) {
    const worst = highest(result.findings.map(f => f.severity));
    lines.push(`${total} finding(s)${worst ? `, highest severity ${worst}` : ""}.`);
  }
  if (flows.length > 0) {
    const worst = highest(flows.map(f => f.severity));
    lines.push(`${flows.length} toxic flow(s)${worst ? `, highest severity ${worst}` : ""}.`);
  }
  if (total > activeFindings) {
    lines.push(
      `${total - activeFindings} finding(s) are not counted here because they are suppressed or ignored in this editor.`
    );
  }
  return lines;
}

function engineLines(result: BawbelFileResult): string[] {
  const lines: string[] = [];
  const ran = (result.engines_run ?? []).map(e => printable(e, 40));
  if (ran.length > 0) {
    lines.push(`Engines that ran: ${listed(ran)}.`);
  }
  const notRun = (result.engines_degraded ?? []).map(
    e => `${printable(e.engine, 40)} (${printable(e.reason, 40)})`
  );
  if (notRun.length > 0) {
    lines.push(`Engines that did not run: ${listed(notRun)}.`);
  }
  return lines;
}

function suppressedLine(result: BawbelFileResult): string[] {
  const n = result.suppressed_findings?.length ?? 0;
  return n > 0 ? [`${n} match(es) were listed by the scanner and not counted.`] : [];
}

/**
 * What one scan result means for the status bar.
 *
 * @param activeFindings - findings to show for this file: after the suppressions of .bawbel-suppress.json
 */
export function verdictOf(result: BawbelFileResult, activeFindings: number): Verdict {
  if (result.has_error) {
    const detail = ["The scanner could not scan this file."];
    if (result.error) {
      detail.push(`The scanner said: ${printable(result.error)}`);
    }
    detail.push("See the Output panel for the scanner's messages.");
    return { state: "error", findings: 0, detail };
  }

  const recommendation = result.recommendation ?? null;
  const reason         = result.recommendation_reason ? printable(result.recommendation_reason) : "";
  const listedAny      = (result.findings?.length ?? 0) > 0 || (result.toxic_flows?.length ?? 0) > 0;
  const tail           = [...engineLines(result), ...suppressedLine(result)];

  if (recommendation === "BLOCK") {
    return {
      state: "block", findings: activeFindings,
      detail: [
        "The scanner recommends BLOCK.",
        ...(reason ? [`Reason: ${reason}`] : []),
        ...countLines(result, activeFindings),
        ...tail,
      ],
    };
  }

  if (recommendation === "REVIEW") {
    return {
      state: "review", findings: activeFindings,
      detail: [
        "The scanner recommends REVIEW.",
        ...(reason ? [`Reason: ${reason}`] : []),
        ...countLines(result, activeFindings),
        ...tail,
      ],
    };
  }

  if (recommendation === "ALLOW") {
    if (listedAny) {
      return {
        state: "review", findings: activeFindings,
        detail: [
          "The scanner recommended ALLOW but listed findings or toxic flows, so this is shown as REVIEW.",
          ...countLines(result, activeFindings),
          ...tail,
        ],
      };
    }
    return {
      state: "nofindings", findings: 0,
      detail: [
        "No findings from the engines that ran.",
        ...tail,
        "ALLOW says what those engines found, and no more.",
      ],
    };
  }

  if (recommendation !== null) {
    return {
      state: "review", findings: activeFindings,
      detail: [
        `The scanner printed a recommendation this extension does not know: ${JSON.stringify(printable(recommendation, 40))}. It is shown as REVIEW.`,
        ...countLines(result, activeFindings),
        ...tail,
      ],
    };
  }

  // No recommendation: a scanner older than 1.4.0.
  const noRecommendation = "This scanner did not print a recommendation. Scanner 1.4.0 or later does.";
  if (activeFindings > 0) {
    return {
      state: "findings", findings: activeFindings,
      detail: [...countLines(result, activeFindings), noRecommendation, ...tail],
    };
  }
  return {
    state: "nofindings", findings: 0,
    detail: [
      listedAny ? "No findings are left to show." : "No findings.",
      ...countLines(result, activeFindings),
      noRecommendation,
      ...tail,
    ],
  };
}

// ── A scan request that gave no result ────────────────────────────────────────

/** Why a changed file is not scanned, when watch mode dropped it in a burst. */
const BURST_DETAIL = [
  "This file changed and is not scanned: many files changed at once, more than watch mode scans.",
  "Save it, or scan the watched folder, to scan it.",
];

/** What scanners 1.3.0 to 1.5.0 print, with exit 0, for a folder with no file they can scan. */
const NO_SCANNABLE_FILES = "No scannable files found.";

function failureVerdict(outcome: ScanOutcome): Verdict {
  if (outcome.exitCode === 0 && outcome.firstOutputLine.trim().toLowerCase() === NO_SCANNABLE_FILES.toLowerCase()) {
    return {
      state: "nothing", findings: 0,
      detail: ["The scanner found no file it can scan in this target.", `It printed: ${NO_SCANNABLE_FILES}`],
    };
  }
  if (outcome.parseError === null && outcome.exitCode === 0) {
    return {
      state: "notscanned", findings: 0,
      detail: ["The scanner found nothing it can scan in this target."],
    };
  }
  const detail = ["The scan of this target failed."];
  if (outcome.exitCode !== 0) {
    detail.push(`The scanner stopped with exit code ${outcome.exitCode}.`);
  }
  if (outcome.firstOutputLine) {
    detail.push(`It printed: ${printable(outcome.firstOutputLine)}`);
  }
  if (outcome.firstStderrLine) {
    detail.push(`It reported: ${printable(outcome.firstStderrLine)}`);
  }
  if (!outcome.firstOutputLine && !outcome.firstStderrLine && outcome.parseError) {
    detail.push(printable(outcome.parseError));
  }
  detail.push("See the Output panel for the scanner's messages.");
  return { state: "error", findings: 0, detail };
}

// ── Results of this session ───────────────────────────────────────────────────

const RANK: Record<VerdictState, number> = {
  notscanned: 0,
  nothing:    1,
  nofindings: 2,
  findings:   3,
  review:     4,
  error:      5,
  block:      6,
};

const NAMES: Record<VerdictState, string> = {
  notscanned: "not scanned",
  nothing:    "nothing to scan",
  nofindings: "no findings",
  findings:   "with findings",
  review:     "REVIEW",
  error:      "scan error",
  block:      "BLOCK",
};

function key(filePath: string): string {
  return normalize(filePath);
}

type Entry =
  | { kind: "result";  result: BawbelFileResult }
  | { kind: "failure"; verdict: Verdict };

/**
 * The newest outcome for each path: a result for a file, or a failed scan of a target (a file or a
 * folder). A path has one entry, so a scan that fails after a good one replaces it, and a good scan
 * after a failed one replaces that. A failed scan of a folder has the folder's own entry and leaves
 * the entries of the files in it as they were.
 * Nothing is stored on disk: a new session starts with every file not scanned.
 */
export class ResultStore {
  private entries = new Map<string, Entry>();

  /** Record what one scan request returned, and what the CLI did. */
  record(target: string, results: BawbelFileResult[], outcome: ScanOutcome): void {
    if (results.length === 0) {
      this.entries.set(key(target), { kind: "failure", verdict: failureVerdict(outcome) });
      return;
    }
    this.entries.delete(key(target));   // a good scan of the target ends an earlier failure of it
    this.recordResults(results);
  }

  /** Record results that arrive with no request, such as from watch mode. */
  recordResults(results: BawbelFileResult[]): void {
    for (const r of results) {
      this.entries.set(key(r.file_path), { kind: "result", result: r });
    }
  }

  /**
   * A file changed and watch mode is not going to scan it. Its old result no longer describes it, so
   * the result is replaced by "not scanned", which the bar shows also while watch mode is on. A later
   * scan of the file replaces this, as it replaces any entry.
   */
  invalidate(filePath: string, detail: string[] = BURST_DETAIL): void {
    this.entries.set(key(filePath), {
      kind: "failure",
      verdict: { state: "notscanned", findings: 0, detail },
    });
  }

  /**
   * Forget what is stored for a path and for everything below it: a deleted file, or a deleted
   * folder. A folder with a similar name is not below it.
   */
  forget(filePath: string): void {
    for (const stored of [...this.entries.keys()]) {
      if (isSameOrBelow(stored, filePath)) { this.entries.delete(stored); }
    }
  }

  /** The verdict for a path, or null when nothing has been recorded for it. */
  verdictForFile(filePath: string, activeFindings: number): Verdict | null {
    const entry = this.entries.get(key(filePath));
    if (!entry) { return null; }
    return entry.kind === "result" ? verdictOf(entry.result, activeFindings) : entry.verdict;
  }

  /**
   * What the status bar shows: the result for the file in the active editor. A file with no result
   * is not scanned, whatever the other files got. With no active file, the most serious result of
   * the session.
   */
  statusFor(
    filePath:      string | undefined,
    activeCountOf: (filePath: string) => number,
    options:       StatusOptions
  ): Status {
    if (!options.cliFound) {
      return {
        state: "notscanned", count: 0,
        detail: [
          "The Bawbel CLI was not found.",
          "Run the command \"Bawbel: Install / Update CLI\", or set bawbel.bawbelPath.",
        ],
      };
    }

    const session = this.sessionLines(activeCountOf);

    if (filePath) {
      const verdict = this.verdictForFile(filePath, activeCountOf(filePath));
      if (verdict) {
        return { state: verdict.state, count: verdict.findings, detail: [...verdict.detail, ...session] };
      }
      if (options.watching) {
        return { state: "watching", count: 0, detail: session };
      }
      return {
        state: "notscanned", count: 0,
        detail: ["This file has not been scanned in this session.", "Save it, or click to scan it.", ...session],
      };
    }

    const worst = this.worst(activeCountOf);
    if (worst) {
      return { state: worst.state, count: worst.findings, detail: [...worst.detail, ...session] };
    }
    if (options.watching) {
      return { state: "watching", count: 0, detail: [] };
    }
    return { state: "notscanned", count: 0, detail: ["Nothing has been scanned in this session."] };
  }

  private verdicts(activeCountOf: (filePath: string) => number): Verdict[] {
    return [...this.entries.values()].map(e =>
      e.kind === "result" ? verdictOf(e.result, activeCountOf(e.result.file_path)) : e.verdict
    );
  }

  private worst(activeCountOf: (filePath: string) => number): Verdict | null {
    const all = this.verdicts(activeCountOf);
    if (all.length === 0) { return null; }
    const top = all.reduce((a, b) => (RANK[b.state] > RANK[a.state] ? b : a));
    const same = all.filter(v => v.state === top.state);
    return {
      state:    top.state,
      findings: same.reduce((sum, v) => sum + v.findings, 0),
      detail:   top.detail,
    };
  }

  private sessionLines(activeCountOf: (filePath: string) => number): string[] {
    const all = this.verdicts(activeCountOf);
    if (all.length === 0) { return []; }
    const counts = new Map<VerdictState, number>();
    for (const v of all) { counts.set(v.state, (counts.get(v.state) ?? 0) + 1); }
    const parts = (Object.keys(RANK) as VerdictState[])
      .sort((a, b) => RANK[b] - RANK[a])
      .filter(s => counts.has(s))
      .map(s => `${counts.get(s)} ${NAMES[s]}`);
    return [`This session: ${parts.join(", ")}.`];
  }
}

// ── Words on screen ───────────────────────────────────────────────────────────

const HEADLINES: Record<StatusState, string> = {
  notscanned: "Bawbel Scanner: not scanned",
  nothing:    "Bawbel Scanner: nothing to scan",
  nofindings: "Bawbel Scanner: no findings",
  findings:   "Bawbel Scanner: findings",
  review:     "Bawbel Scanner: the scanner recommends REVIEW",
  block:      "Bawbel Scanner: the scanner recommends BLOCK",
  error:      "Bawbel Scanner: the scan failed",
  scanning:   "Bawbel Scanner: scan in progress",
  installing: "Bawbel Scanner: installing the CLI",
  watching:   "Bawbel Scanner: watch mode is active",
};

/** The label, tooltip and colour for a state. `count` is the findings to show. */
export function viewOf(state: StatusState, count: number, detail: string[]): View {
  const withCount = (label: string) => (count > 0 ? `${label}, ${count} finding(s)` : label);
  const idle = state !== "scanning" && state !== "installing";
  const tooltip = [HEADLINES[state], ...detail, ...(idle ? ["Click to scan the current file"] : [])].join("\n");

  switch (state) {
    case "notscanned": return { text: "$(circle-slash) Bawbel: not scanned",             tooltip, background: "none" };
    case "nothing":    return { text: "$(circle-slash) Bawbel: nothing to scan",         tooltip, background: "none" };
    case "nofindings": return { text: "$(check) Bawbel: no findings",                    tooltip, background: "none" };
    case "findings":   return { text: `$(warning) Bawbel: ${count} finding(s)`,          tooltip, background: "warning" };
    case "review":     return { text: `$(warning) ${withCount("Bawbel: REVIEW")}`,       tooltip, background: "warning" };
    case "block":      return { text: `$(error) ${withCount("Bawbel: BLOCK")}`,          tooltip, background: "error" };
    case "error":      return { text: "$(error) Bawbel: scan error",                     tooltip, background: "error" };
    case "scanning":   return { text: "$(loading~spin) Bawbel: scanning…",               tooltip, background: "none" };
    case "installing": return { text: "$(loading~spin) Bawbel: installing…",             tooltip, background: "none" };
    case "watching":   return { text: "$(eye) Bawbel: watching",                         tooltip, background: "none" };
  }
}

/** One line of the Output panel for a result. */
export function summaryLine(result: BawbelFileResult): string {
  const name = result.file_path.split(/[\\/]/).pop() || result.file_path;
  const ms   = `${result.scan_time_ms}ms`;
  const n    = result.findings?.length ?? 0;

  if (result.has_error) {
    return `  ✗ ${name}: scan error (${ms})`;
  }

  const bySev = (result.findings ?? []).reduce((acc, f) => {
    acc[f.severity] = (acc[f.severity] ?? 0) + 1;
    return acc;
  }, {} as Record<string, number>);
  const sevStr = SEVERITY_ORDER.filter(s => bySev[s]).map(s => `${bySev[s]} ${s}`).join(" | ");
  const found  = n > 0
    ? `${n} finding(s): ${sevStr} | risk ${result.risk_score}/10`
    : "no findings";

  const rec = result.recommendation ?? null;
  if (rec === "BLOCK" || rec === "REVIEW") {
    const mark   = rec === "BLOCK" ? "✗" : "?";
    const reason = result.recommendation_reason ? printable(result.recommendation_reason) : "";
    const said   = reason ? `${rec}: ${reason}${n > 0 ? `, ${found}` : ""}` : `${rec}, ${found}`;
    return `  ${mark} ${name}: ${said} (${ms})`;
  }
  if (rec === "ALLOW" && n === 0) {
    return `  ✓ ${name}: no findings, ALLOW (${ms})`;
  }
  if (rec !== null) {
    return `  ? ${name}: recommendation ${JSON.stringify(printable(rec, 40))}, ${found} (${ms})`;
  }
  return n === 0
    ? `  - ${name}: no findings, the scanner printed no recommendation (${ms})`
    : `  ✗ ${name}: ${found} (${ms})`;
}
