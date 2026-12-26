/**
 * core/watchRules.ts: which file changes watch mode scans, and how many at once
 *
 * No `vscode` import, so `npm test` can run it.
 *
 * Watch mode asks the editor for file changes. A change is scanned when the file has one of the
 * extensions in `bawbel.scanExtensions` and is not below an ignored folder. When more files wait than
 * the limit, none of them is scanned (see core/scanQueue.ts). The person is told, and offered a scan
 * of the watched folder as a normal command.
 *
 * The delay and the limit are 500 ms and 20 files. Scanner 1.5.0 with YARA, one machine: one small
 * file takes 0.12 s, 200 files in one folder scan take 2.9 s, and 3,000 files in a node_modules tree
 * take 42 s. A scan of the folder would make every save wait, and it would scan ignored folders.
 *
 * CONTRIBUTING: Keep this free of `vscode` imports. The list of folders is fixed here and tested.
 */

import * as path from "path";
import { isSameOrBelow } from "./paths";

/** Changes that arrive within this time are grouped. */
export const WATCH_DELAY_MS = 500;

/** More files than this waiting from the watcher at once are not scanned. */
export const WATCH_LIMIT = 20;

/** A file below a folder with one of these names is never scanned by watch mode. */
export const IGNORED_FOLDERS: readonly string[] = [
  ".git", "node_modules", ".venv", "venv", "__pycache__", ".tox", "build", "dist", "out", "target",
];

/**
 * True when a change to `filePath`, below `root`, is to be scanned. Folder names are matched below
 * `root`, so a watched folder that sits inside a folder called "build" is still watched. The
 * extension is compared in lower case against the list, as scan on save does.
 */
export function isWatched(filePath: string, root: string, extensions: readonly string[]): boolean {
  if (!isSameOrBelow(filePath, root)) { return false; }
  if (!extensions.includes(path.extname(filePath).toLowerCase())) { return false; }
  const folders = path.relative(path.resolve(root), path.resolve(filePath)).split(path.sep).slice(0, -1);
  return !folders.some(name => IGNORED_FOLDERS.includes(name));
}

/** A file name as a glob that matches only that file: the characters a glob reads are put in brackets. */
export function literalGlob(name: string): string {
  return name.replace(/[*?[\]{}]/g, "[$&]");
}

/** The button of the message about a burst. */
export const SCAN_FOLDER_BUTTON = "Scan folder";

/** What the person is told when more files changed than watch mode scans. Nothing was scanned. */
export function burstMessage(count: number, folder: string): string {
  return (
    `Bawbel: ${count} files changed at once, more than the limit of ${WATCH_LIMIT}. ` +
    `They are not scanned, and their old results were removed. Scan ${folder} to scan them.`
  );
}
