/**
 * core/scanQueue.ts: the queue that every scan goes through
 *
 * No `vscode` import, so `npm test` can run it.
 *
 * This is the behaviour before the change: one scan runs, and a request that arrives while it runs is
 * dropped. There is no grouping, no limit, and nothing to stop.
 */

import { ScanRequest } from "./types";

export type ScanSource = "watch" | "save" | "command";

export interface Timers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface QueueOptions {
  delayMs:      number;
  limit:        number;
  timers?:      Timers;
  /** Runs one scan. Resolves with what to show when the scan is done. */
  scan:         (request: ScanRequest, source: ScanSource) => Promise<() => void>;
  /** The scan of the watched folder that replaces a burst of files, or null when nothing is watched. */
  burstRequest: () => ScanRequest | null;
  onStart?:     (request: ScanRequest, source: ScanSource) => void;
  onDone?:      (request: ScanRequest, source: ScanSource, shown: boolean) => void;
  onBurst?:     (count: number, request: ScanRequest) => void;
  onError?:     (request: ScanRequest, error: unknown) => void;
  /** Paths that were deleted while a scan ran, reported after its result is shown. */
  onRemoved?:   (paths: string[]) => void;
  log?:         (line: string) => void;
}

export class ScanQueue {
  private busy = false;

  constructor(private readonly options: QueueOptions) {}

  get running(): boolean { return this.busy; }
  get waiting(): number  { return 0; }

  add(request: ScanRequest, source: ScanSource): void {
    if (this.busy) {
      this.options.log?.("[scanner] Scan already in progress, skipping");
      return;
    }
    this.busy = true;
    void this.run(request, source);
  }

  remove(_path: string): void { /* nothing is removed */ }
  stopWatch(): void { /* nothing to stop */ }
  stopAll(): void { /* nothing to stop */ }

  private async run(request: ScanRequest, source: ScanSource): Promise<void> {
    const o = this.options;
    o.onStart?.(request, source);
    try {
      const show = await o.scan(request, source);
      show();
      o.onDone?.(request, source, true);
    } catch (error) {
      o.onError?.(request, error);
      o.onDone?.(request, source, false);
    } finally {
      this.busy = false;
    }
  }
}
