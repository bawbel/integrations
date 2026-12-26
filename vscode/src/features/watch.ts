/**
 * features/watch.ts: watch mode, the editor's file watcher feeding the scan queue
 *
 * Watch mode does not run a long-lived scanner process. It asks the editor to report changes to
 * files, and asks the queue for a normal single scan of each one that changed. What is scanned
 * (extensions, ignored folders), how changes are grouped, how many at once, and what happens on a
 * delete or a stop is decided in core/watchRules.ts and core/scanQueue.ts, which are tested.
 *
 * CONTRIBUTING: This module only connects the editor's watcher to the queue. Keep rules out of it.
 */

import * as path from "path";
import * as vscode from "vscode";
import { ScanQueue } from "../core/scanQueue";
import { ScanRequest, ScanScope } from "../core/types";
import { isWatched, literalGlob } from "../core/watchRules";
import { watchScanRequest } from "./scanner";

export interface WatchDeps {
  queue:      ScanQueue;
  /** The extensions of `bawbel.scanExtensions`, read when each change arrives. */
  extensions: () => readonly string[];
  /** A file or folder was deleted: its stored result and its squiggles are to go. */
  onDeleted:  (filePath: string) => void;
}

export class WatchController {
  private disposables: Array<{ dispose(): unknown }> = [];
  private active: { scope: ScanScope; target: string } | null = null;

  constructor(private readonly deps: WatchDeps) {}

  get isWatching(): boolean { return this.active !== null; }

  /**
   * The scan of the watched folder that the button of the burst message starts: the same request as
   * the command Scan Folder or Scan Workspace. A watch of one file has no folder to scan.
   */
  folderRequest(): ScanRequest | null {
    if (!this.active || this.active.scope === "file") { return null; }
    return { scope: this.active.scope, target: this.active.target, mode: "full" };
  }

  /** Start watching a file, a folder or the workspace folder. Does nothing when already watching. */
  start(scope: ScanScope, target: string): void {
    if (this.active) { return; }

    const pattern = scope === "file"
      ? new vscode.RelativePattern(vscode.Uri.file(path.dirname(target)), literalGlob(path.basename(target)))
      : new vscode.RelativePattern(vscode.Uri.file(target), "**/*");
    const watcher = vscode.workspace.createFileSystemWatcher(pattern);
    const changed = (uri: vscode.Uri): void => this.changed(uri.fsPath);

    this.disposables = [
      watcher.onDidCreate(changed),
      watcher.onDidChange(changed),
      watcher.onDidDelete(uri => this.deleted(uri.fsPath)),
      watcher,
    ];
    this.active = { scope, target };
  }

  /** Stop the editor's watcher. What the queue holds for the watcher is dropped by the caller. */
  stop(): void {
    for (const d of this.disposables) { d.dispose(); }
    this.disposables = [];
    this.active = null;
  }

  private changed(filePath: string): void {
    if (!this.active) { return; }
    if (!isWatched(filePath, this.active.target, this.deps.extensions())) { return; }
    this.deps.queue.add(watchScanRequest(filePath), "watch");
  }

  private deleted(filePath: string): void {
    if (!this.active) { return; }
    this.deps.queue.remove(filePath);
    this.deps.onDeleted(filePath);
  }
}
