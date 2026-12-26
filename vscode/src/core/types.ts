/**
 * core/types.ts — Bawbel VS Code Extension
 *
 * Single source of truth for all shared types, interfaces, and enums.
 * Every module imports from here. Never define types inline elsewhere.
 *
 * CONTRIBUTING: Adding a new field to BawbelFinding or BawbelFileResult?
 * Add it here first, then update the normaliser in core/parser.ts.
 * Do NOT add fields directly to consuming code.
 */

// ── CLI Output Schema ─────────────────────────────────────────────────────────
// Matches bawbel-scanner v1.0.0 JSON output exactly.
// If the CLI schema changes, update ONLY this file and core/parser.ts.

export interface BawbelFinding {
  rule_id:     string;
  ave_id:      string | null;   // null for a rule that has no AVE record: never link to it
  title:       string;
  description: string;
  severity:    Severity;
  aivss_score?: number;  // OWASP AIVSS score, 0.0-10.0
  line:        number | null;   // null for a finding with no line (the YARA engine reports some)
  col?:        number | null;
  match?:      string;
  engine:      string;
  owasp?:      string[];
}

export interface BawbelFileResult {
  file_path:      string;
  component_type: string;
  risk_score:     number;
  max_severity:   string;
  scan_time_ms:   number;
  has_error:      boolean;
  findings:       BawbelFinding[];
  error?:         string;

  // recommendation, engines_run and engines_degraded come from bawbel-scanner 1.4.0 (1.3.0 prints
  // none of them), recommendation_reason from 1.5.0. toxic_flows and suppressed_findings are printed
  // by 1.3.0 too. Each is optional, and a missing one is a missing value, not an error.
  recommendation?:        string | null;   // "ALLOW" | "REVIEW" | "BLOCK"; null when the scan failed
  recommendation_reason?: string | null;
  toxic_flows?:           ToxicFlow[];
  suppressed_findings?:   BawbelFinding[];
  engines_run?:           string[];
  engines_degraded?:      EngineDegraded[];
}

export interface ToxicFlow {
  flow_id?:  string;
  title?:    string;
  severity?: string;
}

export interface EngineDegraded {
  engine: string;
  reason: string;
  detail: string | null;
}

export type Recommendation = "ALLOW" | "REVIEW" | "BLOCK";

export type Severity = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";

// ── Suppression Schema ────────────────────────────────────────────────────────
// Stored in .bawbel-suppress.json at workspace root.

export interface Suppression {
  rule_id:        string;
  file:           string;   // relative to workspace root
  line:           number | null;   // null: the whole file, for a finding with no line
  reason:         string;
  suppressed_at:  string;   // ISO 8601
  suppressed_by:  string;   // "vscode" | "cli" | username
}

// ── Scan Modes ────────────────────────────────────────────────────────────────

export type ScanScope = "file" | "folder" | "workspace";

export type ScanMode  = "auto"   // on-save: pattern+yara, current file only
                      | "full"   // on-demand: all engines, scoped target
                      | "watch"; // background: a file the editor reported as changed

export interface ScanRequest {
  scope:    ScanScope;
  target:   string;        // absolute path — file or directory
  mode:     ScanMode;
  engines?: string;        // comma-separated engine list, undefined = CLI default
}

// ── Extension State ───────────────────────────────────────────────────────────

/** What a scan said about one file, or about a target that could not be scanned. */
export type VerdictState =
  | "notscanned"   // no result for it
  | "nothing"      // the scanner found no file it can scan in the target (an empty folder)
  | "nofindings"   // ALLOW, or an older scanner that printed no recommendation and no findings
  | "findings"     // findings to show, from a scanner that printed no recommendation
  | "review"       // the scanner recommends REVIEW
  | "block"        // the scanner recommends BLOCK
  | "error";       // the scan failed

export type StatusState =
  | "watching"
  | "scanning"
  | "installing"
  | VerdictState;

// ── Constants ─────────────────────────────────────────────────────────────────

export const SUPPRESS_FILE   = ".bawbel-suppress.json";
export const OUTPUT_CHANNEL  = "Bawbel Scanner";
export const EXTENSION_ID    = "bawbel.bawbel-scanner";
export const DEFAULT_AVE_API_URL = "https://api.aveproject.org";  // setting: bawbel.aveApiUrl
export const MARKETPLACE_URL = "https://marketplace.visualstudio.com/items?itemName=bawbel.bawbel-scanner";

export const SCAN_EXTENSIONS_DEFAULT = [".md", ".yaml", ".yml", ".json", ".txt"];

export const SEVERITY_INDEX: Record<string, number> = {
  CRITICAL: 4,
  HIGH:     3,
  MEDIUM:   2,
  LOW:      1,
  NONE:     0,
};

export const SEVERITY_EMOJI: Record<string, string> = {
  CRITICAL: "🔴",
  HIGH:     "🟠",
  MEDIUM:   "🟡",
  LOW:      "🔵",
};
