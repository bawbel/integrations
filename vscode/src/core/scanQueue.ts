/**
 * core/scanQueue.ts: the queue that every scan goes through
 *
 * No `vscode` import, so `npm test` can run it. Timers and the scan itself are passed in.
 *
 * Scans of the watcher, of a save and of a command all come here, so none is dropped because another
 * is running:
 *   - One scan runs at a time. A request that arrives while it runs waits, and the newest request for
 *     each file is the one that runs.
 *   - A request from the watcher or a save waits for a short delay, so that a burst of events for one
 *     file is one scan. A command does not wait.
 *   - The next scan is the strongest waiting one: a command, then a save, then the watcher. A file
 *     that is waiting from two sources keeps the stronger.
 *   - More files waiting from the watcher than the limit are replaced by one scan of the watched
 *     folder. Changes below that folder, while it waits, are covered by it.
 *   - A delete drops what waits for the file or folder, and the result of a running scan of it is not
 *     shown. A path deleted while any scan runs is reported after its result is shown, because a
 *     folder scan can carry a result for a file that is gone.
 *   - Stopping the watcher drops what the watcher asked for. Saves and commands stay.
 *
 * A running scan cannot be cancelled: how processes are started is not this module's business. It
 * ends, and its result is not shown when it was cancelled.
 *
 * CONTRIBUTING: Keep this free of `vscode` imports. A change to a rule is a change to the tests.
 */

import { isSameOrBelow, normalize } from "./paths";
import { ScanRequest } from "./types";

export type ScanSource = "watch" | "save" | "command";

const STRENGTH: Record<ScanSource, number> = { watch: 0, save: 1, command: 2 };

export interface Timers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const realTimers: Timers = {
  set:   (fn, ms) => setTimeout(fn, ms),
  clear: handle  => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export interface QueueOptions {
  delayMs:      number;
  limit:        number;
  timers?:      Timers;
  /** Runs one scan. Resolves with what to show when the scan is done. */
  scan:         (request: ScanRequest, source: ScanSource) => Promise<() => void>;
  /** Before the change: the scan of the watched folder that replaces a burst of files. */
  burstRequest?: () => ScanRequest | null;
  onStart?:     (request: ScanRequest, source: ScanSource) => void;
  onDone?:      (request: ScanRequest, source: ScanSource, shown: boolean) => void;
  /** The files that waited from the watcher when there were more than the limit. */
  onBurst?:     (files: string[]) => void;
  onError?:     (request: ScanRequest, error: unknown) => void;
  /** Paths that were deleted while a scan ran, reported after its result is shown. */
  onRemoved?:   (paths: string[]) => void;
  log?:         (line: string) => void;
}

interface Entry   { key: string; request: ScanRequest; source: ScanSource; }
interface Running extends Entry { cancelled: boolean; removed: string[]; }

export class ScanQueue {
  private readonly grouping = new Map<string, Entry>();   // waiting for the delay to be over
  private readonly ready    = new Map<string, Entry>();   // delay over; waiting for the running scan
  private readonly timers:  Timers;
  private timer:   unknown = null;
  private current: Running | null = null;

  constructor(private readonly options: QueueOptions) {
    this.timers = options.timers ?? realTimers;
  }

  get running(): boolean { return this.current !== null; }
  get waiting(): number  { return this.grouping.size + this.ready.size; }

  /** Ask for a scan. The newest request for a file replaces an older one that has not started. */
  add(request: ScanRequest, source: ScanSource): void {
    const key = normalize(request.target);

    // not logged: a branch switch can cover hundreds of files
    if (source === "watch" && this.coveredByBurst(key)) { return; }

    if (source === "command" || this.ready.has(key)) {
      const earlier = this.grouping.get(key);
      this.grouping.delete(key);
      this.put(this.ready, { key, request, source: earlier ? stronger(earlier.source, source) : source });
      this.disarmIfEmpty();
      this.pump();
      return;
    }

    this.put(this.grouping, { key, request, source });
    if (this.timer === null) {
      this.timer = this.timers.set(() => this.flush(), this.options.delayMs);
    }
  }

  /** A file or folder was deleted: nothing waits for it, and a running scan of it is not shown. */
  remove(deleted: string): void {
    for (const map of [this.grouping, this.ready]) {
      for (const key of [...map.keys()]) {
        if (isSameOrBelow(key, deleted)) { map.delete(key); }
      }
    }
    if (this.current) {
      if (isSameOrBelow(this.current.key, deleted)) { this.current.cancelled = true; }
      this.current.removed.push(deleted);
    }
    this.disarmIfEmpty();
  }

  /** Drop what the watcher asked for. A scan that a save or a command asked for stays. */
  stopWatch(): void {
    for (const map of [this.grouping, this.ready]) {
      for (const [key, entry] of [...map]) {
        if (entry.source === "watch") { map.delete(key); }
      }
    }
    if (this.current?.source === "watch") { this.current.cancelled = true; }
    this.disarmIfEmpty();
  }

  /** Drop everything that waits, and the timer. A scan that runs ends unseen. */
  stopAll(): void {
    this.grouping.clear();
    this.ready.clear();
    this.disarmIfEmpty();
    if (this.current) { this.current.cancelled = true; }
  }

  // ── Internals ──────────────────────────────────────────────────────────────

  private put(map: Map<string, Entry>, entry: Entry): void {
    const earlier = map.get(entry.key);
    // the newest request wins; a file waiting from two sources keeps the stronger one
    map.set(entry.key, earlier ? { ...entry, source: stronger(earlier.source, entry.source) } : entry);
  }

  /** The delay is over: what was grouped now waits for the running scan, within the limit. */
  private flush(): void {
    this.timer = null;
    for (const entry of this.grouping.values()) { this.put(this.ready, entry); }
    this.grouping.clear();
    this.applyLimit();
    this.pump();
  }

  private applyLimit(): void {
    const files = [...this.ready.values()].filter(e => e.source === "watch" && e.request.scope === "file");
    if (files.length <= this.options.limit) { return; }
    const burst = this.options.burstRequest?.() ?? null;
    if (!burst) { return; }
    for (const entry of files) { this.ready.delete(entry.key); }
    this.put(this.ready, { key: normalize(burst.target), request: burst, source: "watch" });
    this.log(`[queue] ${files.length} files changed at once, more than the limit of ${this.options.limit}: one scan of ${burst.target}`);
    this.options.onBurst?.(files.map(e => e.request.target));
  }

  /** A folder scan that has not started yet will read this file when it does. */
  private coveredByBurst(key: string): boolean {
    const burst = this.options.burstRequest?.() ?? null;
    if (!burst) { return false; }
    const folder = normalize(burst.target);
    return folder !== key && isSameOrBelow(key, folder) && (this.ready.has(folder) || this.grouping.has(folder));
  }

  private pump(): void {
    if (this.current || this.ready.size === 0) { return; }
    let next: Entry | null = null;
    for (const entry of this.ready.values()) {
      if (next === null || STRENGTH[entry.source] > STRENGTH[next.source]) { next = entry; }
    }
    if (next === null) { return; }
    const chosen = next;
    this.ready.delete(chosen.key);
    void this.run(chosen).catch(error => this.options.onError?.(chosen.request, error));
  }

  private async run(entry: Entry): Promise<void> {
    const o = this.options;
    const running: Running = { ...entry, cancelled: false, removed: [] };
    this.current = running;
    o.onStart?.(entry.request, entry.source);

    let show: (() => void) | null = null;
    try {
      show = await o.scan(entry.request, entry.source);
    } catch (error) {
      o.onError?.(entry.request, error);
    }

    this.current = null;
    const shown = show !== null && !running.cancelled;
    try {
      if (shown && show !== null) { show(); }
      if (running.removed.length > 0) { o.onRemoved?.(running.removed); }
    } catch (error) {
      o.onError?.(entry.request, error);
    }
    o.onDone?.(entry.request, entry.source, shown);
    this.pump();
  }

  private disarmIfEmpty(): void {
    if (this.grouping.size === 0 && this.timer !== null) {
      this.timers.clear(this.timer);
      this.timer = null;
    }
  }

  private log(line: string): void { this.options.log?.(line); }
}

function stronger(a: ScanSource, b: ScanSource): ScanSource {
  return STRENGTH[a] >= STRENGTH[b] ? a : b;
}
