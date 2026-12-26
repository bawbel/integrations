/**
 * features/scanner.ts: scan runner
 *
 * Runs one scan: `bawbel scan <target> --format json`, and reads the output. Which scans run, and
 * when, is decided by the queue in core/scanQueue.ts: a scan on save, a command and watch mode all
 * go through it, and each is the same single scan.
 *
 * CONTRIBUTING: This module ONLY runs a scan and returns what it said.
 * It does NOT update diagnostics, status bar, or UI. Those live in ui/.
 * Keep this module pure: input = ScanRequest, output = BawbelFileResult[] and what the CLI did.
 */

import * as vscode from "vscode";
import { LIMITS, runProgram } from "../core/run";
import { parseCliOutput } from "../core/parser";
import { BawbelFileResult, ScanRequest } from "../core/types";
import { ScanOutcome, summaryLine } from "../core/verdict";

// ── Engines ───────────────────────────────────────────────────────────────────
// No scan passes a list of engines: a scan on save, a command, a folder scan and watch mode all run
// every engine that is installed in the CLI, except that the LLM stage runs for a command only. The lines below, which would limit some scans to
// pattern and YARA, are commented out and stay so.
// const ENGINES_FAST = "pattern,yara";
// const ENGINES_FULL = undefined; // undefined = CLI default (all configured engines)

/**
 * The settings of the CLI for a scan that no person asked for: a save, or watch mode. The LLM stage
 * and the LLM filter send the file text to a provider, so they run only for a command. Two variables,
 * because scanner 1.3.0 does not switch the filter off with the first.
 */
const BACKGROUND_ENV = { BAWBEL_LLM_ENABLED: "false", BAWBEL_META_ANALYZER_ENABLED: "false" };

// ── Scanner ───────────────────────────────────────────────────────────────────

/** What one scan returned: the results, which can be empty, and what the CLI did. */
export interface ScanDone {
  results: BawbelFileResult[];
  outcome: ScanOutcome;
}

export class Scanner {
  private log:        vscode.OutputChannel;
  private bawbelPath: string;

  constructor(bawbelPath: string, log: vscode.OutputChannel) {
    this.bawbelPath = bawbelPath;
    this.log        = log;
  }

  /**
   * Run a single scan. It never throws: a scan that fails has no results, and the outcome says why.
   * Nothing here stops a second scan from running at the same time; the queue runs one at a time.
   *
   * @param byCommand - a person started this scan, so the LLM stage may run if they have set it up
   */
  async scan(request: ScanRequest, byCommand: boolean): Promise<ScanDone> {
    const args = this.buildArgs(request);
    this.log.appendLine(`\n$ ${this.bawbelPath} ${args.join(" ")}`);

    const res = await runProgram(this.bawbelPath, args, {
      timeoutMs: request.scope === "file" ? LIMITS.file : LIMITS.folder,
      env:       byCommand ? undefined : BACKGROUND_ENV,
    });

    this.log.appendLine(`[scanner] exit: ${res.code}`);
    if (res.stderr.trim()) {
      this.log.appendLine(`[scanner] stderr: ${res.stderr.trim()}`);
    }

    const { results, error } = parseCliOutput(res.stdout, request.target);

    if (error) {
      this.log.appendLine(`[scanner] parse error: ${error}`);
    }

    this.logSummary(results);
    return {
      results,
      outcome: {
        target:          request.target,
        exitCode:        res.code,
        parseError:      error,
        firstOutputLine: firstLine(res.stdout),
        firstStderrLine: firstLine(res.stderr),
      },
    };
  }

  // ── Argument builder ────────────────────────────────────────────────────────

  private buildArgs(request: ScanRequest): string[] {
    const args: string[] = ["scan", request.target, "--format", "json"];

    // Recursive for folder and workspace scopes
    if (request.scope === "folder" || request.scope === "workspace") {
      args.push("--recursive");
    }

    // Engine restriction for fast modes
    // const engines = request.engines
    //   ?? (request.mode === "auto" ? ENGINES_FAST : ENGINES_FULL);

    // if (engines) {
    //   args.push("--engines", engines);
    // }

    return args;
  }

  // ── Logging ─────────────────────────────────────────────────────────────────

  private logSummary(results: BawbelFileResult[]): void {
    for (const r of results) {
      this.log.appendLine(summaryLine(r));
    }
  }
}

/** The first non-empty line of CLI output, cut short. */
function firstLine(text: string): string {
  const line = text.split(/\r?\n/).find(l => l.trim() !== "") ?? "";
  return line.trim().slice(0, 300);
}

// ── Scope helpers ─────────────────────────────────────────────────────────────

/**
 * Build a ScanRequest for an on-save auto scan of a single file.
 */
export function autoScanRequest(filePath: string): ScanRequest {
  return { scope: "file", target: filePath, mode: "auto" };
}

/**
 * Build a ScanRequest for a file that watch mode saw change. It is the same scan as a save.
 */
export function watchScanRequest(filePath: string): ScanRequest {
  return { scope: "file", target: filePath, mode: "watch" };
}

/**
 * Build a ScanRequest for a full on-demand workspace scan.
 */
export function fullWorkspaceScanRequest(workspacePath: string): ScanRequest {
  return { scope: "workspace", target: workspacePath, mode: "full" };
}

/**
 * Build a ScanRequest for a full on-demand folder scan.
 */
export function fullFolderScanRequest(folderPath: string): ScanRequest {
  return { scope: "folder", target: folderPath, mode: "full" };
}
