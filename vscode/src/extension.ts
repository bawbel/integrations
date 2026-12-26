/**
 * extension.ts: Bawbel Scanner VS Code Extension v1.2.0
 *
 * This file is the ONLY entry point. It is intentionally thin:
 *   - Wires modules together
 *   - Registers commands, events, providers
 *   - Delegates all work to feature modules
 *
 * CONTRIBUTING:
 *   - Adding a new command? Register it here, implement it in features/.
 *   - Adding a new UI element? Implement it in ui/, import here.
 *   - NEVER add business logic directly in this file.
 *   - Keep this file under 250 lines. If it grows, extract a module.
 *
 * Module map:
 *   core/types.ts        — shared types and constants
 *   core/cli.ts          — binary discovery, process execution
 *   core/parser.ts       — CLI output normalisation
 *   core/suppressions.ts — .bawbel-suppress.json read/write
 *   core/remediation.ts  — inline "How to fix" hints per rule
 *   features/scanner.ts  — scan orchestration (auto / full / watch)
 *   features/diagnostics.ts — VS Code diagnostic rendering
 *   features/codeActions.ts — right-click quick-fix actions
 *   ui/statusBar.ts      — status bar item
 *   ui/reportPanel.ts    — bawbel report webview
 */

import * as path from "path";
import * as vscode from "vscode";

import { detectInstallPlan, findBawbel, getBawbelVersion, installBawbel, readEngineCheck, setLog } from "./core/cli";
import {
  INSTALL_DOCS_URL,
  manualInstallCommand,
  manualInstallMessage,
  olderCliMessage,
  parseVersion,
  shouldWarnOlder,
} from "./core/install";
import { hasLine, placeOf, refOf } from "./core/findingId";
import { InstallFlow } from "./core/installFlow";
import { normalize } from "./core/paths";
import { ScanQueue } from "./core/scanQueue";
import { SCAN_FOLDER_BUTTON, WATCH_DELAY_MS, WATCH_LIMIT, burstMessage } from "./core/watchRules";
import { addSuppression, removeSuppression, loadSuppressions, getSuppressFilePath } from "./core/suppressions";
import {
  BawbelFinding,
  ScanRequest,
  ScanScope,
  SCAN_EXTENSIONS_DEFAULT,
  OUTPUT_CHANNEL,
  SUPPRESS_FILE,
} from "./core/types";
import { aveRecordsIndexLink } from "./core/links";

import { Scanner, autoScanRequest, fullWorkspaceScanRequest, fullFolderScanRequest } from "./features/scanner";
import { WatchController } from "./features/watch";
import { DiagnosticsManager } from "./features/diagnostics";
import { BawbelCodeActionProvider } from "./features/codeActions";
import { StatusBarManager } from "./ui/statusBar";
import { ResultStore } from "./core/verdict";
import { ReportPanel } from "./ui/reportPanel";

// ── Extension-level state ─────────────────────────────────────────────────────

let log:         vscode.OutputChannel;
let statusBar:   StatusBarManager;
let diagnostics: DiagnosticsManager;
let scanner:     Scanner | null = null;
const store = new ResultStore();
let warnedOlder = false;   // the warning about an old CLI is given once per session
let bawbelPath:  string  | null = null;

// Who may ask to install, and what is said while a question is open or an install runs, is decided
// in core/installFlow.ts. These are the ports it uses.
const installFlow = new InstallFlow({
  detect:     detectInstallPlan,
  ask:        async question => (await vscode.window.showInformationMessage(question, "Install", "Not now")) === "Install",
  showManual: showManualInstall,
  run:        plan  => installBawbel(log, plan),
  find:       findBawbel,
  engines:    found => readEngineCheck(found, log),
  tell: (level, text) => {
    if (level === "info")         { vscode.window.showInformationMessage(text); }
    else if (level === "warning") { vscode.window.showWarningMessage(text); }
    else                          { vscode.window.showErrorMessage(text); }
  },
  installing: () => statusBar.update("installing"),
  changed:    () => refreshStatusBar(),
});

// Every scan goes through one queue: watch mode, a scan on save and the commands. What waits, what
// runs next, and the limit for many changes at once are decided in core/scanQueue.ts. These are the
// ports it uses.
let burstMessageOpen = false;   // one message about a burst at a time
const queue: ScanQueue = new ScanQueue({
  delayMs:      WATCH_DELAY_MS,
  limit:        WATCH_LIMIT,
  scan: async (request, source) => {
    // the queue holds a request, not a CLI: the CLI is whatever the extension uses when it runs
    const run = scanner;
    if (!run) { return () => { /* no CLI, nothing to show */ }; }
    const done = await run.scan(request, source === "command");
    return () => {
      store.record(request.target, done.results, done.outcome);
      diagnostics.applyResults(done.results);
    };
  },
  // a watcher scan of one file is quick: the bar stays as it is. Anything else shows "scanning".
  onStart:      (request, source) => { if (source !== "watch" || request.scope !== "file") { statusBar.update("scanning"); } },
  onDone:       () => refreshStatusBar(),
  onBurst:      files => tellAboutBurst(files),
  onError:      (request, error) => log.appendLine(`[scanner] ${request.target}: ${String(error)}`),
  onRemoved:    paths => paths.forEach(forgetPath),
  onStale:      files => markNotScanned(files),
  log:          line => log.appendLine(line),
});

const watch: WatchController = new WatchController({
  queue,
  extensions: () => vscode.workspace.getConfiguration("bawbel").get<string[]>("scanExtensions", SCAN_EXTENSIONS_DEFAULT),
  onDeleted:  forgetPath,
});

/**
 * More files changed than watch mode scans. None is scanned, and an old result must not stay for a
 * changed file: it is removed, and the bar shows "not scanned". One message tells the person, with a
 * button that scans the watched folder as a normal command. No second message while one is open.
 */
function tellAboutBurst(files: string[]): void {
  markNotScanned(files);

  const folder = watch.folderRequest();
  if (!folder || burstMessageOpen) { return; }
  burstMessageOpen = true;
  void Promise.resolve(vscode.window.showInformationMessage(burstMessage(files.length, folder.target), SCAN_FOLDER_BUTTON))
    .catch(() => undefined)
    .then(choice => {
      burstMessageOpen = false;
      if (choice === SCAN_FOLDER_BUTTON) { queue.add(folder, "command"); }
    });
}

/**
 * Files changed and are not scanned: their result and squiggles are removed, and the bar shows "not
 * scanned" for them. Also for files that a scan covered while the burst arrived: its result is old.
 */
function markNotScanned(files: string[], reason?: string[]): void {
  for (const file of files) {
    store.invalidate(file, reason);
    diagnostics.forget(file);
  }
  refreshStatusBar();
}

/** A file or folder is gone: its stored result and its squiggles go with it. */
function forgetPath(filePath: string): void {
  store.forget(filePath);
  diagnostics.forget(filePath);
  refreshStatusBar();
}

/** Stop the watcher and drop everything that waits. */
function stopEverything(): void {
  watch.stop();
  queue.stopAll();
}

// ── Activation ────────────────────────────────────────────────────────────────

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  log       = vscode.window.createOutputChannel(OUTPUT_CHANNEL);
  statusBar = new StatusBarManager();
  diagnostics = new DiagnosticsManager(
    vscode.languages.createDiagnosticCollection("bawbel")
  );

  setLog(log);
  log.appendLine("Bawbel Scanner v1.2.0 activating...");

  const codeActionProvider = vscode.languages.registerCodeActionsProvider(
    [
      { scheme: "file", language: "markdown" },
      { scheme: "file", language: "yaml" },
      { scheme: "file", language: "json" },
      { scheme: "file", pattern: "**/*.{md,yaml,yml,json,txt}" },
    ],
    new BawbelCodeActionProvider(diagnostics),
    { providedCodeActionKinds: BawbelCodeActionProvider.PROVIDED_KINDS }
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("bawbel.scanFile",          cmdScanFile),
    vscode.commands.registerCommand("bawbel.scanWorkspace",     cmdScanWorkspace),
    vscode.commands.registerCommand("bawbel.scanFolder",        cmdScanFolder),
    vscode.commands.registerCommand("bawbel.startWatch",        cmdStartWatch),
    vscode.commands.registerCommand("bawbel.stopWatch",         cmdStopWatch),
    vscode.commands.registerCommand("bawbel.showReport",        cmdShowReport),
    vscode.commands.registerCommand("bawbel.suppressFinding",   cmdSuppressFinding),
    vscode.commands.registerCommand("bawbel.unsuppressFinding", cmdUnsuppressFinding),
    vscode.commands.registerCommand("bawbel.showSuppressions",  cmdShowSuppressions),
    vscode.commands.registerCommand("bawbel.installCLI",        cmdInstallCLI),
    vscode.commands.registerCommand("bawbel.openPiranhaDB",     cmdOpenAveRecords),
    vscode.commands.registerCommand("bawbel.clearAndRescan",    cmdClearAndRescan),
    vscode.workspace.onDidSaveTextDocument(onDidSave),
    vscode.window.onDidChangeActiveTextEditor(onEditorChange),
    codeActionProvider,
    { dispose: stopEverything }
  );

  // A CLI that was found stays found. While the start-up question was open, a save may have found one.
  const found = await ensureCLI();
  if (found) { adoptCLI(found); }
  if (!bawbelPath) { refreshStatusBar(); return; }

  refreshStatusBar();
  const version = await getBawbelVersion(bawbelPath);
  log.appendLine(`Bawbel Scanner v1.2.0 ready (CLI: ${version ?? "unknown"})`);
  void warnIfOlder(version);   // not awaited: the person may leave the message open
  log.appendLine(`Suppressions: ${getSuppressFilePath() ?? "(no workspace)"}`);

  const config = vscode.workspace.getConfiguration("bawbel");
  if (config.get<boolean>("watchMode", false)) {
    await cmdStartWatch();
  }
}

export function deactivate(): void {
  stopEverything();
}

// ── CLI setup ─────────────────────────────────────────────────────────────────

/** Use this CLI. When it is the one already in use, nothing changes. */
function adoptCLI(found: string): void {
  if (scanner && bawbelPath === found) { return; }
  bawbelPath = found;
  scanner    = new Scanner(found, log);
}

async function ensureCLI(): Promise<string | null> {
  const found = await findBawbel();
  if (found) { return found; }
  // The CLI was not found. Show that in the tooltip now, whatever the person answers and however
  // long the question stays open.
  refreshStatusBar();
  return installFlow.request(true);
}

/** Neither pipx nor uv: run nothing, show the command and the link. */
async function showManualInstall(): Promise<void> {
  const choice = await vscode.window.showWarningMessage(manualInstallMessage(), "Copy command", "Open install page");
  if (choice === "Copy command") {
    await vscode.env.clipboard.writeText(manualInstallCommand());
  } else if (choice === "Open install page") {
    await vscode.env.openExternal(vscode.Uri.parse(INSTALL_DOCS_URL));
  }
}

/** One warning per session when the CLI is older than 1.5.0. */
async function warnIfOlder(versionText: string | null): Promise<void> {
  if (!shouldWarnOlder(versionText, warnedOlder)) { return; }
  warnedOlder = true;
  const choice = await vscode.window.showWarningMessage(
    olderCliMessage(parseVersion(versionText ?? "") ?? "unknown"),
    "Install / Update CLI", "Not now"
  );
  if (choice === "Install / Update CLI") { await cmdInstallCLI(); }
}

// ── Commands ──────────────────────────────────────────────────────────────────

async function cmdScanFile(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) { vscode.window.showInformationMessage("Bawbel: no active file to scan."); return; }
  await runScan(autoScanRequest(editor.document.fileName), true);
}

async function cmdScanWorkspace(): Promise<void> {
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder) { vscode.window.showInformationMessage("Bawbel: no workspace folder open."); return; }
  log.show(true);
  await runScan(fullWorkspaceScanRequest(folder.uri.fsPath), true);
}

async function cmdScanFolder(): Promise<void> {
  const result = await vscode.window.showOpenDialog({
    canSelectFolders: true, canSelectFiles: false, canSelectMany: false,
    openLabel: "Scan this folder",
    defaultUri: vscode.workspace.workspaceFolders?.[0]?.uri,
  });
  if (!result || result.length === 0) { return; }
  log.show(true);
  await runScan(fullFolderScanRequest(result[0].fsPath), true);
}

async function cmdStartWatch(): Promise<void> {
  // A command the person starts, so it may ask to install, like Scan Current File.
  if (!scanner) {
    const found = await ensureCLI();
    if (!found) { refreshStatusBar(); return; }
    adoptCLI(found);
  }
  if (watch.isWatching) { vscode.window.showInformationMessage("Bawbel: watch mode already active."); return; }

  const config = vscode.workspace.getConfiguration("bawbel");
  const scope  = config.get<string>("watchScope", "workspace") as ScanScope;

  let target: string = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? "";

  if (scope === "file") {
    target = vscode.window.activeTextEditor?.document.fileName ?? "";
    if (!target) { vscode.window.showInformationMessage("Bawbel: open a file to watch it."); return; }
  } else if (scope === "folder") {
    const pick = await vscode.window.showOpenDialog({
      canSelectFolders: true, canSelectFiles: false, canSelectMany: false,
      openLabel: "Watch this folder",
    });
    if (!pick || pick.length === 0) { return; }
    target = pick[0].fsPath;
  }

  if (!target) { return; }

  watch.start(scope, target);
  refreshStatusBar();
  vscode.window.showInformationMessage(`Bawbel: watch mode started (${scope})`);
}

function cmdStopWatch(): void {
  watch.stop();
  queue.stopWatch();
  refreshStatusBar();
  vscode.window.showInformationMessage("Bawbel: watch mode stopped.");
}

async function cmdShowReport(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) { vscode.window.showInformationMessage("Bawbel: open a file to view its report."); return; }
  if (!bawbelPath) { return; }
  await ReportPanel.show(bawbelPath, editor.document.fileName, log);
}

async function cmdSuppressFinding(filePath: string, finding: BawbelFinding): Promise<void> {
  const reason = await vscode.window.showInputBox({
    prompt:      `Suppress ${finding.rule_id} ${hasLine(finding) ? "on" : "in"} ${placeOf(finding)}: why is this a false positive?`,
    placeHolder: "e.g. documentation example, test fixture, intentional pattern",
    value:       "false positive",
  });
  if (reason === undefined) { return; }
  await addSuppression(filePath, finding, reason);
  diagnostics.reRender(filePath);
  refreshStatusBar();
  vscode.window.showInformationMessage(`Suppressed ${refOf(finding)}: saved to ${SUPPRESS_FILE}`);
  log.appendLine(`[suppress] ${finding.rule_id} in ${filePath}${hasLine(finding) ? `:${finding.line}` : ""}: "${reason}"`);
}

function cmdUnsuppressFinding(filePath: string, finding: BawbelFinding): void {
  removeSuppression(filePath, finding);
  diagnostics.reRender(filePath);
  refreshStatusBar();
  vscode.window.showInformationMessage(`Suppression removed for ${refOf(finding)}`);
  log.appendLine(`[suppress] removed ${finding.rule_id} in ${filePath}${hasLine(finding) ? `:${finding.line}` : ""}`);
}

function cmdShowSuppressions(): void {
  const suppressions = loadSuppressions();
  if (suppressions.length === 0) { vscode.window.showInformationMessage("Bawbel: no active suppressions."); return; }
  log.show(true);
  log.appendLine(`\n=== Active Suppressions (${SUPPRESS_FILE}) ===`);
  for (const s of suppressions) {
    log.appendLine(`  ${s.file}${typeof s.line === "number" ? `:${s.line}` : ""}  [${s.rule_id}]  reason: "${s.reason}"  (${s.suppressed_at.slice(0,10)})`);
  }
  log.appendLine(`Total: ${suppressions.length}`);
}

async function cmdInstallCLI(): Promise<void> {
  const found = await installFlow.request(true);
  if (found) { adoptCLI(found); }
  refreshStatusBar();
}

function cmdOpenAveRecords(): void {
  vscode.env.openExternal(vscode.Uri.parse(aveRecordsIndexLink()));
}

// ── Event handlers ────────────────────────────────────────────────────────────

/** True when the editor has the file open with changes that are not saved. */
function hasUnsavedChanges(filePath: string): boolean {
  const key = normalize(filePath);
  return vscode.workspace.textDocuments.some(d => d.isDirty && normalize(d.uri.fsPath) === key);
}

async function cmdClearAndRescan(filePath: string): Promise<void> {
  // Called after the quick fix "Ignore this line" has put a bawbel-ignore comment into the open document.
  // The scanner reads the comment itself, but it reads the file on disk, so a scan before the document
  // is saved would bring the old finding back. The extension does not save the file for the person.
  // The squiggle goes at once.
  diagnostics.clearFile(filePath);
  refreshStatusBar();

  // Small delay to let the WorkspaceEdit settle, so that the document shows whether it has unsaved changes
  await new Promise(resolve => setTimeout(resolve, 300));

  if (hasUnsavedChanges(filePath)) {
    // Start no scan. The file is not scanned, and the scan on save follows when the person saves.
    markNotScanned([filePath], [
      "This file has unsaved changes, so it was not scanned.",
      "It is scanned when you save it, if bawbel.scanOnSave is on. Otherwise run Scan Current File.",
    ]);
    return;
  }
  await runScan(autoScanRequest(filePath), false);
}

async function onDidSave(document: vscode.TextDocument): Promise<void> {
  const config = vscode.workspace.getConfiguration("bawbel");
  if (!config.get<boolean>("scanOnSave", true)) { return; }
  const exts = config.get<string[]>("scanExtensions", SCAN_EXTENSIONS_DEFAULT);
  if (!exts.includes(path.extname(document.fileName).toLowerCase())) { return; }
  await runScan(autoScanRequest(document.fileName), false);
}

function onEditorChange(_editor: vscode.TextEditor | undefined): void {
  refreshStatusBar();
}

// ── Shared helpers ────────────────────────────────────────────────────────────

/**
 * Ask the queue for a scan. `mayAsk` is true for a command the person starts (scan file, folder or
 * workspace). A scan on save and the rescan after an inline ignore pass false: with no CLI they only
 * look for it, and then do nothing. They never ask to install, never say anything about it, and
 * leave the status bar alone. The scan itself is not awaited: the queue runs it, and shows its result.
 */
async function runScan(request: ScanRequest, mayAsk: boolean): Promise<void> {
  if (!scanner) {
    const found = mayAsk ? await ensureCLI() : await findBawbel();
    if (!found) {
      if (mayAsk) { refreshStatusBar(); }
      return;
    }
    adoptCLI(found);
  }
  queue.add(request, mayAsk ? "command" : "save");
}

/**
 * The status bar shows the result for the file in the active editor. A file that has no result is
 * "not scanned", whatever the other files got.
 */
function refreshStatusBar(): void {
  const file   = vscode.window.activeTextEditor?.document.fileName;
  const status = store.statusFor(file, f => diagnostics.activeFindingsIn(f), {
    watching: watch.isWatching,
    cliFound: bawbelPath !== null,
  });
  statusBar.update(status.state, status.count, status.detail);
}
