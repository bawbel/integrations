/**
 * core/cli.ts — bawbel binary manager
 *
 * Responsible for:
 *   - Locating the bawbel binary (PATH, pip install locations, user config)
 *   - Installing bawbel-scanner with pipx or uv (plans come from core/install.ts)
 *
 * CONTRIBUTING: Every process is started by runProgram() of core/run.ts, without a shell.
 */

import * as os from "os";
import * as vscode from "vscode";
import { EngineCheck, InstallPlan, checkEngines, installPlan } from "./install";
import { LIMITS, runProgram } from "./run";
import { OUTPUT_CHANNEL } from "./types";

// ── Binary Discovery ──────────────────────────────────────────────────────────

const HOME = os.homedir();

const CANDIDATE_PATHS = [
  "bawbel",
  "/usr/local/bin/bawbel",
  "/usr/bin/bawbel",
  `${HOME}/.local/bin/bawbel`,
  `${HOME}/.local/pipx/bawbel/bin/bawbel`,
];

/**
 * Find the bawbel binary.
 * Checks user config first, then common install locations.
 * Returns null if not found anywhere.
 */
export async function findBawbel(): Promise<string | null> {
  const config    = vscode.workspace.getConfiguration("bawbel");
  const configured = config.get<string>("bawbelPath", "").trim();

  if (configured) {
    const result = await runProgram(configured, ["--version"], { timeoutMs: LIMITS.short });
    if (result.code === 0) { return configured; }
    // Configured path is wrong — warn but continue auto-detect
    getLog().appendLine(
      `[cli] WARNING: bawbel.bawbelPath "${configured}" did not start; looking for bawbel in the usual places`
    );
  }

  for (const candidate of CANDIDATE_PATHS) {
    // On Windows "/usr/..." is a folder of the current drive, which other users may be able to create.
    if (process.platform === "win32" && candidate.startsWith("/usr/")) { continue; }
    const result = await runProgram(candidate, ["--version"], { timeoutMs: LIMITS.short });
    if (result.code === 0) { return candidate; }
  }

  return null;
}

/**
 * Which of pipx and uv is there, as a plan for the install. null when neither answers `--version`:
 * the caller then runs nothing. The tools are looked up on the PATH by name only.
 */
export async function detectInstallPlan(): Promise<InstallPlan | null> {
  const pipx = (await runProgram("pipx", ["--version"], { timeoutMs: LIMITS.short })).code === 0;
  const uv   = !pipx && (await runProgram("uv", ["--version"], { timeoutMs: LIMITS.short })).code === 0;
  return installPlan({ pipx, uv });
}

/**
 * Run the install command of a plan. The program and its arguments are the fixed text of the plan.
 * Returns true when the command exited 0. That is not proof that the install is what was asked for:
 * the caller checks the result with readEngineCheck().
 */
export async function installBawbel(log: vscode.OutputChannel, plan: InstallPlan): Promise<boolean> {
  log.appendLine(`[cli] Running: ${plan.display}`);
  const result = await runProgram(plan.command, plan.args, { timeoutMs: LIMITS.install });

  if (result.code === 0) {
    log.appendLine(`[cli] ${plan.tool} finished with exit 0`);
    return true;
  }

  log.appendLine(`[cli] Install failed (exit ${result.code}):\n${lastChars(result.stderr)}`);
  return false;
}

/** Run `bawbel version` on the CLI the extension will use, and read the YARA line. */
export async function readEngineCheck(bawbelPath: string, log: vscode.OutputChannel): Promise<EngineCheck> {
  const result = await runProgram(bawbelPath, ["version"], { timeoutMs: LIMITS.short });
  log.appendLine(`[cli] ${bawbelPath} version (exit ${result.code}):\n${lastChars(result.stdout + result.stderr)}`);
  return checkEngines(result.code === 0 ? result.stdout : "");
}

function lastChars(text: string, max: number = 2000): string {
  return text.length > max ? `...${text.slice(-max)}` : text;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

// Lazy reference to output channel — avoids circular dependency
let _log: vscode.OutputChannel | null = null;
function getLog(): vscode.OutputChannel {
  if (!_log) { _log = vscode.window.createOutputChannel(OUTPUT_CHANNEL); }
  return _log;
}

export function setLog(log: vscode.OutputChannel): void {
  _log = log;
}

/**
 * Get the bawbel version string.
 * Returns null if bawbel is not found.
 */
export async function getBawbelVersion(bawbelPath: string): Promise<string | null> {
  const result = await runProgram(bawbelPath, ["--version"], { timeoutMs: LIMITS.short });
  if (result.code !== 0) { return null; }
  return (result.stdout || result.stderr).trim();
}
