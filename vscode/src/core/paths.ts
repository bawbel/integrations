/**
 * core/paths.ts: paths as keys, and "below a folder"
 *
 * No `vscode` import, so `npm test` can run it.
 */

import * as path from "path";

/** A path as a key: absolute, with no dots, and without regard to case on Windows. */
export function normalize(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

/** True when `candidate` is `ancestor` or is below it. A folder with a similar name is not below it. */
export function isSameOrBelow(candidate: string, ancestor: string): boolean {
  const c = normalize(candidate);
  const a = normalize(ancestor);
  if (c === a) { return true; }
  return c.startsWith(a.endsWith(path.sep) ? a : a + path.sep);
}
