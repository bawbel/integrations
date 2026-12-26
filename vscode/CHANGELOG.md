# Changelog

## [Unreleased]

## [1.2.0] - 2026-12-26

### Security
- A program is started without a shell on every platform. On Windows the extension used the shell, and
  the path of the scanned file was part of the command line, so a file name could be read as a
  command. On Windows a program is now looked up in the absolute folders of the PATH only, not in the
  current folder or in the workspace. A `.cmd` or `.bat` file can no longer be used as `bawbel`,
  `pipx` or `uv` there; the installers of pipx, uv and pip create a `.exe`.
- `bawbel.bawbelPath` and `bawbel.aveApiUrl` are read from the user settings, not from the settings of
  a workspace. A repository could name the program that the extension starts. If you set one of them in
  a `.vscode/settings.json`, move it to your user settings.
- The scanner's LLM stage does not run for a scan on save or in watch mode. It runs, if you have set it
  up, for a scan or report that you start with a command.
- The extension says that it needs a trusted workspace and files on disk.

### Added
- The titles of the quick fixes are plain text. They held codes such as `$(shield)`.
- The hover of a finding with no line says so, and that it is shown at the first line of the file.
  For a rule with no description it gives a general hint, not the text `YARA rule matched`.
- A time limit for each program: 2 minutes for a file, 30 minutes for a folder. A scan that takes
  longer is stopped and shown as `scan error`.
- `bawbel.aveApiUrl` setting: the base URL for AVE record links (default
  https://api.aveproject.org). A value that is not an http(s) URL falls back to the default.

### Changed
- The README and the Marketplace description say what is true today. They give no count of rules and no
  timing. They say that a scan runs every engine that is installed in the CLI, and that when the CLI has
  the `llm` extra and `BAWBEL_LLM_MODEL` or a provider key is set, the scanner's LLM stage sends the
  text of the file to that provider for a scan or report that you start; `BAWBEL_LLM_ENABLED=false`
  stops it. They say how to install the CLI, what each state of the status bar means, and what the
  extension does not do: it reports what the scanner finds in the text of a file, `no findings` does
  not mean there is no risk, a script next to a skill may not be read, and it blocks nothing.
- The Marketplace version badge is removed from the README: the service that drew it has retired it.
  The hover example is the text that the extension shows for a real finding.
- The settings say what they do. `bawbel.bawbelPath` names the places where the extension looks for
  `bawbel`, `bawbel.scanOnSave` says that every installed engine runs and discloses the LLM stage, and
  `bawbel.scanExtensions` says that watch mode uses it too.
- The hint for `bawbel-mcp-tool-poisoning` is there, under the id that the scanner has. The hint that
  was removed under the next heading was written for `bawbel-mcp-tool-poison`, which the scanner does
  not have.

### Fixed
- `Bawbel: Install / Update CLI` and the install offered at start-up no longer run pip. pip stops
  with `externally-managed-environment` on current Ubuntu Python, and a plain
  `bawbel-scanner` has no YARA rules. The extension now uses pipx if it is present, else uv, and
  runs `pipx install --force "bawbel-scanner[yara]"` or `uv tool install --force "bawbel-scanner[yara]"`,
  with fixed arguments. `--force` is needed: a plain `pipx install` keeps an installation that is
  already there and exits 0. The question before every install shows the exact command. With neither
  tool nothing is run, and the command and https://bawbel.io/docs/#install are shown. After the install
  the extension runs `bawbel version` and says so when YARA is not active, instead of reporting
  success. It warns once per session when the CLI is older than 1.5.0.
- A scan on save no longer asks to install the CLI, once for every save. With no CLI it does
  nothing, and the status bar tooltip says how to install. Only the start-up
  check and the commands Scan File, Scan Folder, Scan Workspace and Install / Update CLI ask. A
  second request while a question is still open says that it is waiting for an answer; "already
  running" is said only while the install command runs. With no CLI the tooltip named the command
  `Bawbel: Install CLI`; the command is `Bawbel: Install / Update CLI`.
- The quick fix **Ignore this line** no longer brings the finding back. It put the comment into the open
  document and scanned the file on disk 300 ms later, which has no comment until the file is saved, so
  the finding returned (measured with scanners 1.3.0 and 1.5.0, which read the comment themselves). With
  unsaved changes the extension now starts no scan and does not save the file for you: the squiggle goes,
  the file shows `not scanned`, and the scan on save follows. With no unsaved changes it scans as before.
- The extension no longer hides findings itself. Its own ignore filter never matched a rule id or an AVE
  id, and it hid every finding on a line that ends with the text `bawbel-ignore`, also as plain text,
  which the scanner reports (REVIEW in 1.4.0 and 1.5.0). The scanner reads the comment, so a finding
  that it reports is shown.
- A finding with no line (the YARA engine reports some, with `"line": null`) got no quick fix. It now
  gets **Suppress ... in this file**, not **Ignore this line**. Suppress and remove work for it, and no
  prompt, message or list says `line null`. A suppression entry with `"line": null`, or with no `line`,
  suppresses the finding of that rule that has no line.
- A burst of changes that arrives while a scan runs no longer gets its old result back. Watch mode
  removes the result of each file of a burst, so that the bar shows `not scanned` for it. A scan
  that was running and covers one of those files (the file, or a folder above it) showed its result
  afterwards, and the old result, such as `no findings`, came back. After such a scan the files it
  covers are marked `not scanned` again.
- A finding of a rule that has no AVE record (`ave_id` is `null`, as for `bawbel-action-required-run`
  in scanner 1.5.0) showed `AVE: null` and a link to `/records/null`, and had no "Ignore this line" or
  "Suppress" quick fix. It now shows `Rule: <rule id>`, no link, and its quick fixes.
- The fix hints for eight rule ids that scanner 1.5.0 does not have are removed
  (`bawbel-exfiltration`, `bawbel-instruction-override`, `bawbel-mcp-tool-poison`,
  `bawbel-memory-persistence`, `bawbel-role-impersonation`, `bawbel-supply-chain`,
  `bawbel-unsafe-eval`, `bawbel-vision-injection`). A rule with no hint shows the finding's own
  description, labelled "Guidance", and the generic text when the description is empty.
- A folder with no file the scanner can scan shows `nothing to scan`. It showed `scan error`,
  because the scanner prints `No scannable files found.` and exits 0.
- `Bawbel: Start Watch Mode` with no CLI asks to install, as `Bawbel: Scan Current File` does. It did
  nothing and said nothing.
- Watch mode shows results. It ran `bawbel scan --watch` and read the output one line at a time. The
  scanner prints the JSON over many lines after a text banner, and without its `watch` extra it
  stops with `watchdog not installed`, so no result was ever shown. Watch mode now uses the editor's
  file watcher and the normal single scan. The commands and scopes are the same. Changes are grouped
  for half a second. Files below `.git`, `node_modules`, virtual environments and build folders are
  ignored, and only the extensions in `bawbel.scanExtensions` are scanned. A deleted file loses its
  result and its squiggles. `Bawbel: Stop Watch Mode` ends the watcher and the scans that wait for
  it. More than 20 changed files at once, such as after a branch switch, are not scanned: their old
  results and squiggles are removed, the status bar shows `not scanned` for them, and one message
  gives the number of files and a button that scans the watched folder as a normal command. Saves and
  commands are scanned as usual.
- Every scan goes through one queue. A scan requested while another ran was dropped, with one line
  in the Output panel. It now waits and runs next, with the newest request for each file. A save is
  scanned while watch mode is on, also when the file is outside the watched scope.
- A CLI that a save found stays found when the start-up question is answered "Not now". The status
  bar said the CLI was not found.
- The status bar no longer says `clean`. It showed `✓ clean` at start, with the CLI missing, after
  a scan that failed, and for a result of REVIEW with no findings, because one number (the count of
  findings) decided. It now shows what the scanner said for the file in the active editor: no
  findings (ALLOW), `REVIEW`, `BLOCK`, findings, scan error, or not scanned. The tooltip gives the
  reason, for example which script was not read, and which engines ran and which did not. The
  parser reads `recommendation`, `recommendation_reason`, `toxic_flows`, `suppressed_findings`,
  `engines_run` and `engines_degraded`. The recommendation, `engines_run` and `engines_degraded`
  come from scanner 1.4.0 and `recommendation_reason` from 1.5.0. A scanner that prints fewer of
  them still works: with no recommendation and no findings the label is `no findings` and the
  tooltip says the scanner printed no recommendation. The newest outcome for a file wins: after
  a good scan, a scan that fails (a crash, a refused symlink, a deleted file) shows scan error.
- Hover shows the OWASP AIVSS score (`aivss_score`) as `AIVSS: x/10`. It read the
  retired `cvss_ai` field, which bawbel-scanner no longer emits, and showed
  `CVSS-AI: undefined/10`.
- Finding links, the "View record" quick action, the report footer, and the
  `bawbel.openPiranhaDB` command (now titled "Bawbel: Open AVE records") point at
  https://api.aveproject.org. They pointed at the offline api.piranha.bawbel.io.

## [1.1.0] — 2026-04-26

### Added
- **Full modular architecture** — extension refactored into `core/`, `features/`,
  `ui/` modules. Each module has a single responsibility. Contributors change one
  file without breaking others. See README for module map.
- **`Bawbel: Scan Folder…`** — pick any folder in the workspace to scan
- **`Bawbel: Show Report`** (`Cmd+Alt+R`) — opens `bawbel report` output in a
  webview panel beside the editor. Full remediation guide: AVE IDs, CVSS-AI scores,
  OWASP mapping, step-by-step fix instructions.
- **Watch mode** — `Bawbel: Start Watch Mode` spawns a background `bawbel --watch`
  process. Scope: file / folder / workspace (configurable). Uses pattern+yara only
  (~25ms) — never slows the machine.
- **`bawbel.watchScope`** setting — `file` | `folder` | `workspace`
- **`bawbel.watchMode`** setting — auto-start watch on activation (default: false)
- **FP suppression** — right-click any finding → suppress false positive → enter
  reason → saved to `.bawbel-suppress.json`. Suppressed findings show as faded hints.
- **Remove suppression** — right-click a suppressed hint → remove suppression
- **`Bawbel: Show Suppressions`** — lists all active suppressions in Output panel
- **Right-click Explorer** — scan folder or workspace from the file tree
- **Animated GIF demos** in README — scan, report, FP suppression, watch mode

### Changed
- `extension.ts` is now a thin orchestrator under 250 lines — zero business logic
- `core/types.ts` is the single source of truth for all shared types
- `core/parser.ts` is the only place that parses CLI JSON output
- Auto-scan on save skips automatically when watch mode is active (no duplicate scans)
- Status bar count excludes suppressed findings
- Watch mode uses `pattern,yara` engines only — Semgrep/LLM never run in background

### Fixed
- Binary detection covers pipx installs and `~/.local/bin/` paths
- Suppression re-renders diagnostics from cache — no re-scan needed

## [1.0.1] — 2026-04-26

### Fixed
- JSON parsing — correct CLI output schema (`file_path` not `file`)
- Binary detection — calls `bawbel` directly, not `python3 -m bawbel`
- Hover tooltip shows full finding detail
- Keybinding conflict — `Cmd+Shift+B` → `Cmd+Alt+B`

### Added
- Inline remediation hints (12 rule IDs)
- Output panel logging — stdout, stderr, exit code per scan
- `bawbel.bawbelPath` setting

## [1.0.0] — 2026-04-26

### Added
- Initial release
- Inline diagnostics, status bar, auto-scan on save
- Workspace scan, PiranhaDB links, auto-install CLI