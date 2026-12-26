/**
 * core/watchRules.ts: which file changes watch mode scans, and how many at once
 *
 * No `vscode` import, so `npm test` can run it.
 *
 * This is the behaviour before the change: nothing is ignored, and nothing is escaped.
 */

/** Changes that arrive within this time are grouped. */
export const WATCH_DELAY_MS = 500;

/** More files than this waiting from the watcher at once become one scan of the watched folder. */
export const WATCH_LIMIT = 20;

/** Folders whose files watch mode never scans. */
export const IGNORED_FOLDERS: readonly string[] = [];

/** True when a change to `filePath`, below `root`, is to be scanned. */
export function isWatched(_filePath: string, _root: string, _extensions: readonly string[]): boolean {
  return true;
}

/** A file name as a glob that matches only that file. */
export function literalGlob(name: string): string {
  return name;
}

/** What the person is told when a burst of changes is scanned as one folder scan. */
export function burstMessage(_count: number, _folder: string): string {
  return "";
}
