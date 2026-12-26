/**
 * core/run.ts: how a program is started
 *
 * No `vscode` import, so `npm test` can run it. Every process of the extension starts here.
 *
 *   - No shell, on any platform. A file name is an argument and is never read as a command. On
 *     Windows this means that a `.cmd` or `.bat` file cannot be started: pipx, uv and pip install
 *     `bawbel` as a `.exe`.
 *   - On Windows a program given by name is looked up in the absolute folders of the PATH only. The
 *     system's own search starts with the current folder, which can be the folder of a project.
 *   - A program that does not end within its time limit is stopped, and the result says so.
 */

import * as cp   from "child_process";
import * as fs   from "fs";
import * as path from "path";

export interface CommandResult {
  code:   number;
  stdout: string;
  stderr: string;
}

export interface RunOptions {
  timeoutMs: number;
  /** Variables set for this program only, on top of the environment of the extension. */
  env?:      Record<string, string>;
}

/** Time limits, in milliseconds. */
export const LIMITS = {
  short:   30_000,        // --version, version, git config
  file:    120_000,       // one file, or a report of it
  folder:  30 * 60_000,   // a folder or a workspace
  install: 15 * 60_000,   // pipx or uv, with its downloads
};

function isFile(file: string): boolean {
  try { return fs.statSync(file).isFile(); } catch { return false; }
}

/**
 * The program to start for a command. Outside Windows, and for a command that is a path, this is the
 * command itself. null when a name is in no absolute folder of the PATH.
 */
export function resolveProgram(
  cmd:      string,
  platform: string = process.platform,
  pathVar:  string = process.env.PATH ?? "",
  exists:   (file: string) => boolean = isFile
): string | null {
  if (platform !== "win32" || /[\\/]/.test(cmd)) { return cmd; }
  const name = /\.exe$/i.test(cmd) ? cmd : `${cmd}.exe`;
  for (const entry of pathVar.split(";")) {
    const dir = entry.trim().replace(/^"(.*)"$/, "$1");
    if (!/^([a-z]:[\\/]|\\\\)/i.test(dir)) { continue; }   // a relative folder, or an empty entry
    const file = path.win32.join(dir, name);
    if (exists(file)) { return file; }
  }
  return null;
}

/** Run a program and collect what it prints. Never throws: a program that cannot start has code 1. */
export function runProgram(cmd: string, args: string[], options: RunOptions): Promise<CommandResult> {
  const program = resolveProgram(cmd);
  if (program === null) {
    return Promise.resolve({ code: 1, stdout: "", stderr: `${cmd} was not found on the PATH` });
  }
  return new Promise(resolve => {
    let stdout = "";
    let stderr = "";
    let proc: cp.ChildProcessWithoutNullStreams;
    try {
      proc = cp.spawn(program, args, { shell: false, env: { ...process.env, ...options.env } });
    } catch (error) {
      resolve({ code: 1, stdout: "", stderr: error instanceof Error ? error.message : String(error) });
      return;
    }

    const timer = setTimeout(() => {
      proc.kill("SIGKILL");
      // Not left to "close": a child of the program can keep the streams open.
      resolve({
        code: 1, stdout: "",
        stderr: `Stopped: no result within ${Math.round(options.timeoutMs / 1000)} seconds.`,
      });
    }, options.timeoutMs);

    proc.stdout.on("data", (d: Buffer) => { stdout += d.toString(); });
    proc.stderr.on("data", (d: Buffer) => { stderr += d.toString(); });
    proc.on("error", err => { clearTimeout(timer); resolve({ code: 1, stdout: "", stderr: err.message }); });
    proc.on("close", code => { clearTimeout(timer); resolve({ code: code ?? 1, stdout, stderr }); });
  });
}
