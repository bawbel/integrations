/**
 * core/cli.ts — bawbel binary manager
 *
 * Responsible for:
 *   - Locating the bawbel binary (PATH, pip install locations, user config)
 *   - Installing bawbel-scanner with pipx or uv (plans come from core/install.ts)
 *   - Spawning scan processes and streaming output
 *
 * CONTRIBUTING: All process spawning goes through runCommand() or spawnWatch().
 * Never use cp.exec() — it buffers everything and blocks on large output.
 */

import * as cp   from "child_process";
import * as path from "path";
import * as vscode from "vscode";
import { EngineCheck, InstallPlan, checkEngines, installPlan } from "./install";
import { OUTPUT_CHANNEL } from "./types";

// ── Types ─────────────────────────────────────────────────────────────────────

export interface CommandResult {
  code:   number;
  stdout: string;
  stderr: string;
}

// ── Binary Discovery ──────────────────────────────────────────────────────────

const CANDIDATE_PATHS = [
  "bawbel",
  "/usr/local/bin/bawbel",
  "/usr/bin/bawbel",
  `${process.env.HOME}/.local/bin/bawbel`,
  `${process.env.HOME}/.local/pipx/bawbel/bin/bawbel`,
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
    const result = await runCommand(configured, ["--version"]);
    if (result.code === 0) { return configured; }
    // Configured path is wrong — warn but continue auto-detect
    getLog().appendLine(
      `[cli] WARNING: bawbel.bawbelPath "${configured}" not found — falling back to auto-detect`
    );
  }

  for (const candidate of CANDIDATE_PATHS) {
    const result = await runCommand(candidate, ["--version"]);
    if (result.code === 0) { return candidate; }
  }

  return null;
}

/**
 * Which of pipx and uv is there, as a plan for the install. null when neither answers `--version`:
 * the caller then runs nothing. The tools are looked up on the PATH by name only.
 */
export async function detectInstallPlan(): Promise<InstallPlan | null> {
  const pipx = (await runCommand("pipx", ["--version"])).code === 0;
  const uv   = !pipx && (await runCommand("uv", ["--version"])).code === 0;
  return installPlan({ pipx, uv });
}

/**
 * Run the install command of a plan. The program and its arguments are the fixed text of the plan.
 * Returns true when the command exited 0. That is not proof that the install is what was asked for:
 * the caller checks the result with readEngineCheck().
 */
export async function installBawbel(log: vscode.OutputChannel, plan: InstallPlan): Promise<boolean> {
  log.appendLine(`[cli] Running: ${plan.display}`);
  const result = await runCommand(plan.command, plan.args);

  if (result.code === 0) {
    log.appendLine(`[cli] ${plan.tool} finished with exit 0`);
    return true;
  }

  log.appendLine(`[cli] Install failed (exit ${result.code}):\n${lastChars(result.stderr)}`);
  return false;
}

/** Run `bawbel version` on the CLI the extension will use, and read the YARA line. */
export async function readEngineCheck(bawbelPath: string, log: vscode.OutputChannel): Promise<EngineCheck> {
  const result = await runCommand(bawbelPath, ["version"]);
  log.appendLine(`[cli] ${bawbelPath} version (exit ${result.code}):\n${lastChars(result.stdout + result.stderr)}`);
  return checkEngines(result.code === 0 ? result.stdout : "");
}

function lastChars(text: string, max: number = 2000): string {
  return text.length > max ? `...${text.slice(-max)}` : text;
}

// ── Process Execution ─────────────────────────────────────────────────────────

/**
 * Run a command and collect stdout/stderr.
 * Safe to call frequently — spawns and closes cleanly.
 */
export function runCommand(
  cmd:  string,
  args: string[]
): Promise<CommandResult> {
  return new Promise(resolve => {
    let stdout = "";
    let stderr = "";

    const proc = cp.spawn(cmd, args, {
      shell: process.platform === "win32",
    });

    proc.stdout.on("data", (d: Buffer) => { stdout += d.toString(); });
    proc.stderr.on("data", (d: Buffer) => { stderr += d.toString(); });

    proc.on("error", err => {
      resolve({ code: 1, stdout: "", stderr: err.message });
    });

    proc.on("close", code => {
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

/**
 * Spawn a long-running watch process.
 * Returns the ChildProcess — caller is responsible for killing it.
 *
 * @param bawbelPath - Absolute path to bawbel binary
 * @param args       - Scan arguments (path, --watch, etc.)
 * @param onData     - Called with each chunk of stdout
 * @param onError    - Called with each chunk of stderr
 * @param onExit     - Called when the process exits
 */
export function spawnWatch(
  bawbelPath: string,
  args:       string[],
  onData:     (chunk: string) => void,
  onError:    (chunk: string) => void,
  onExit:     (code: number | null) => void
): cp.ChildProcess {
  const proc = cp.spawn(bawbelPath, args, {
    shell: process.platform === "win32",
  });

  proc.stdout?.on("data", (d: Buffer) => onData(d.toString()));
  proc.stderr?.on("data", (d: Buffer) => onError(d.toString()));
  proc.on("error", err  => onError(err.message));
  proc.on("close", code => onExit(code));

  return proc;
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
  const result = await runCommand(bawbelPath, ["--version"]);
  if (result.code !== 0) { return null; }
  return (result.stdout || result.stderr).trim();
}
