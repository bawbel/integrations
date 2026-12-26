/**
 * core/install.ts: how the extension installs the CLI, and what it says about it
 *
 * No `vscode` import, so `npm test` can run it.
 *
 * The install uses pipx if it is present, else uv. It installs `bawbel-scanner[yara]`, so that the
 * YARA rules are there, and it uses `--force`: a plain `pipx install` keeps an installation that is
 * already there (an older version, or one without YARA) and exits 0, and a plain `uv tool install`
 * keeps the older version. The commands were run for real; see the pull request that added this file.
 *
 * The arguments are fixed text. The only input of installPlan() is which tools are present, so no
 * file path, setting or workspace text can reach them. The extension installs neither tool and
 * never runs pip: with neither tool it runs nothing and shows the command and a link.
 *
 * CONTRIBUTING: Keep this free of `vscode` imports. A change to a command is a change to the tests.
 */

export const INSTALL_SPEC = "bawbel-scanner[yara]";
export const INSTALL_DOCS_URL = "https://bawbel.io/docs/#install";
export const RECOMMENDED_VERSION = "1.5.0";

export type InstallTool = "pipx" | "uv";

export interface InstallPlan {
  tool:    InstallTool;
  command: string;       // the program that is run
  args:    string[];     // its arguments, fixed text
  display: string;       // the command as a person would type it
}

const ARGS: Record<InstallTool, readonly string[]> = {
  pipx: ["install", "--force", INSTALL_SPEC],
  uv:   ["tool", "install", "--force", INSTALL_SPEC],
};

/** An argument as it is typed in a shell: the extra has brackets, so it is quoted. */
function typed(arg: string): string {
  return /^[A-Za-z0-9._\/-]+$/.test(arg) ? arg : `"${arg}"`;
}

/**
 * What to run, given which tools answered `--version`. pipx comes first, then uv. With neither,
 * null: nothing is run.
 */
export function installPlan(present: { pipx: boolean; uv: boolean }): InstallPlan | null {
  const tool: InstallTool | null = present.pipx ? "pipx" : present.uv ? "uv" : null;
  if (tool === null) { return null; }
  const args = [...ARGS[tool]];
  return { tool, command: tool, args, display: [tool, ...args.map(typed)].join(" ") };
}

/** The command to show when neither tool is there. */
export function manualInstallCommand(): string {
  return installPlan({ pipx: true, uv: false })?.display ?? "";
}

/** The question asked before every install. It shows the exact command. */
export function installQuestion(plan: InstallPlan): string {
  return `Bawbel Scanner: install or update the CLI, with the YARA rules, by running this command?\n\n${plan.display}`;
}

/** What is shown when neither pipx nor uv is there. Nothing has been run. */
export function manualInstallMessage(): string {
  return (
    "Bawbel Scanner: neither pipx nor uv was found, so nothing was run. " +
    `Install one of them, then run: ${manualInstallCommand()}\n\nSee ${INSTALL_DOCS_URL}`
  );
}

// ── The check after the install ──────────────────────────────────────────────

export type YaraState = "active" | "inactive" | "unknown";

export interface EngineCheck {
  version:  string | null;
  yara:     YaraState;
  yaraLine: string | null;
}

// Colour codes, in case a terminal setting reaches the output.
const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;

/**
 * Read `bawbel version`. YARA is active only for a line that starts with a check mark and says
 * "active". A line that starts with a cross, or says "not installed", is inactive. Anything else,
 * or no YARA line, is unknown.
 */
export function checkEngines(versionOutput: string): EngineCheck {
  const text = versionOutput.replace(ANSI, "");
  const version = /^\s*Version:\s*(\S+)/m.exec(text)?.[1] ?? parseVersion(text);
  const line = text.split(/\r?\n/).find(l => /^\s*\S+\s+YARA\b/.test(l)) ?? null;

  let yara: YaraState = "unknown";
  if (line !== null) {
    if (/^\s*[✗✘×]/.test(line) || /not installed/i.test(line)) {
      yara = "inactive";
    } else if (/^\s*[✓✔]/.test(line) && /\bactive\b/i.test(line)) {
      yara = "active";
    }
  }
  return { version, yara, yaraLine: line === null ? null : line.trim() };
}

export interface Notice {
  level: "info" | "warning";
  text:  string;
}

/**
 * What to tell the person after the install command finished. Only YARA active on a CLI of
 * 1.5.0 or later is reported as done. Everything else says what is wrong. `bawbelPath` is the CLI
 * the extension will run, which may not be the one that was just installed.
 */
export function afterInstall(check: EngineCheck, bawbelPath: string): Notice {
  const old = check.version !== null && isOlderThan(check.version, RECOMMENDED_VERSION);

  if (check.yara === "active" && !old) {
    const what = check.version === null ? "The CLI" : `Bawbel Scanner CLI ${check.version}`;
    return { level: "info", text: `${what} is installed, and the extension runs ${bawbelPath}. YARA is active.` };
  }

  const problems: string[] = [];
  if (check.yara === "inactive") {
    problems.push(`YARA is not active in ${bawbelPath}, the CLI the extension runs. The extension will run with the pattern rules only.`);
  } else if (check.yara === "unknown") {
    problems.push(`The extension could not tell whether YARA is on in ${bawbelPath}, the CLI it runs.`);
  }
  if (old) {
    problems.push(
      `The CLI the extension runs (${bawbelPath}) is ${check.version}, older than ${RECOMMENDED_VERSION}. ` +
      "Another bawbel earlier on the PATH may be the one the extension finds."
    );
  }
  return {
    level: "warning",
    text:  `The install command finished, but there is a problem. ${problems.join(" ")} ` +
           "The output of bawbel version is in the Output panel.",
  };
}

// ── The CLI is older than 1.5.0 ──────────────────────────────────────────────

const VERSION = /(?<![\d.])(\d+\.\d+\.\d+(?:[-.]?(?:a|b|rc|dev)\d*)?)/i;

/** The version in `bawbel --version` or `bawbel version` output, or null. */
export function parseVersion(text: string): string | null {
  return VERSION.exec(text)?.[1] ?? null;
}

function numbers(version: string): { parts: number[]; pre: boolean } | null {
  const m = /^(\d+)\.(\d+)\.(\d+)(.*)$/.exec(version.trim());
  if (!m) { return null; }
  return { parts: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] !== "" };
}

/** True when `version` is older than `minimum`. A release candidate is older than its release. */
export function isOlderThan(version: string, minimum: string): boolean {
  const a = numbers(version);
  const b = numbers(minimum);
  if (a === null || b === null) { return false; }
  for (let i = 0; i < 3; i++) {
    if (a.parts[i] !== b.parts[i]) { return a.parts[i] < b.parts[i]; }
  }
  return a.pre && !b.pre;
}

/** Warn once per session, and only for a CLI whose version is known and older than 1.5.0. */
export function shouldWarnOlder(versionText: string | null, alreadyWarned: boolean): boolean {
  if (alreadyWarned || versionText === null) { return false; }
  const version = parseVersion(versionText);
  return version !== null && isOlderThan(version, RECOMMENDED_VERSION);
}

export function olderCliMessage(version: string): string {
  return (
    `Bawbel Scanner: the CLI is ${version}, older than ${RECOMMENDED_VERSION}. ` +
    "Older versions print less about their results, so the status bar can show less. Install or update it?"
  );
}
