/**
 * core/install.ts: how the extension installs the CLI, and what it says about it
 *
 * No `vscode` import, so `npm test` can run it.
 *
 * This version holds what the extension does today, behind the interface the tests use: it installs
 * with pip, installs no YARA extra, checks nothing afterwards and never warns about an old CLI.
 * The tests for the new behaviour fail on it.
 */

export const INSTALL_SPEC = "bawbel-scanner";
export const INSTALL_DOCS_URL = "https://bawbel.io/docs/";
export const RECOMMENDED_VERSION = "1.5.0";

export type InstallTool = "pipx" | "uv" | "pip";

export interface InstallPlan {
  tool:    InstallTool;
  command: string;       // the program that is run
  args:    string[];     // its arguments, fixed text
  display: string;       // the command as a person would type it
}

export function installPlan(_present: { pipx: boolean; uv: boolean }): InstallPlan | null {
  return {
    tool:    "pip",
    command: "pip3",
    args:    ["install", "--upgrade", INSTALL_SPEC],
    display: "pip3 install --upgrade bawbel-scanner",
  };
}

export function installQuestion(_plan: InstallPlan): string {
  return "Bawbel Scanner: CLI not found. Install bawbel-scanner now?";
}

export function manualInstallMessage(): string {
  return "";
}

export type YaraState = "active" | "inactive" | "unknown";

export interface EngineCheck {
  version:  string | null;
  yara:     YaraState;
  yaraLine: string | null;
}

export function checkEngines(_versionOutput: string): EngineCheck {
  return { version: null, yara: "unknown", yaraLine: null };
}

export interface Notice {
  level: "info" | "warning";
  text:  string;
}

export function afterInstall(_check: EngineCheck, _bawbelPath: string): Notice {
  return { level: "info", text: "Bawbel Scanner CLI installed ✓" };
}

export function parseVersion(_text: string): string | null {
  return null;
}

export function isOlderThan(_version: string, _minimum: string): boolean {
  return false;
}

export function shouldWarnOlder(_versionText: string | null, _alreadyWarned: boolean): boolean {
  return false;
}

export function olderCliMessage(_version: string): string {
  return "";
}
