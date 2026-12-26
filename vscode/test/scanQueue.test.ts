// The queue that every scan goes through: watch mode, scan on save and the scan commands.
// Pure module: no VS Code host needed. Run with `npm test`.
//
// The timers are fakes that the test advances, and a scan is a promise that the test finishes, so
// nothing here depends on the clock. The rules these tests hold:
//   - changes within the delay are grouped, and the newest request for a file wins
//   - one scan runs at a time, and a request that arrives while it runs is kept and runs next
//   - a command runs before a save, and a save before the watcher
//   - more files waiting from the watcher than the limit are not scanned: they are dropped and
//     reported together, and saves and commands are not counted
//   - a delete drops what waits for the file or folder, and a result that arrives for it is not shown
//   - stopping the watcher drops what the watcher asked for; saves and commands are kept

import { test } from "node:test";
import assert from "node:assert/strict";
import { QueueOptions, ScanQueue, ScanSource, Timers } from "../src/core/scanQueue";
import { ScanRequest } from "../src/core/types";

const DELAY = 500;
const LIMIT = 3;
const ROOT: ScanRequest = { scope: "workspace", target: "/work/ws", mode: "watch" };

const file = (target: string, engines?: string): ScanRequest => ({ scope: "file", target, mode: "watch", engines });

const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) { await Promise.resolve(); }
  await new Promise<void>(resolve => setImmediate(resolve));
};

class FakeTimers implements Timers {
  private next = 1;
  private jobs = new Map<number, { at: number; fn: () => void }>();
  private now = 0;

  set(fn: () => void, ms: number): unknown { const id = this.next++; this.jobs.set(id, { at: this.now + ms, fn }); return id; }
  clear(handle: unknown): void { this.jobs.delete(handle as number); }
  get pending(): number { return this.jobs.size; }

  async advance(ms: number): Promise<void> {
    const end = this.now + ms;
    for (;;) {
      const due = [...this.jobs.entries()].filter(([, j]) => j.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) { break; }
      this.jobs.delete(due[0]);
      this.now = due[1].at;
      due[1].fn();
      await settle();
    }
    this.now = end;
    await settle();
  }
}

function rig(overrides: Partial<QueueOptions> = {}) {
  const timers = new FakeTimers();
  const started: Array<{ request: ScanRequest; source: ScanSource }> = [];
  const finishers: Array<() => void> = [];
  const failers: Array<(e: Error) => void> = [];
  const shown: string[] = [];
  const done: Array<{ target: string; shown: boolean }> = [];
  const bursts: string[][] = [];
  const errors: string[] = [];
  let active = 0;
  let mostActive = 0;

  const queue = new ScanQueue({
    delayMs: DELAY, limit: LIMIT, timers,
    scan: (request, source) => new Promise((resolve, reject) => {
      started.push({ request, source });
      active++; mostActive = Math.max(mostActive, active);
      finishers.push(() => { active--; resolve(() => shown.push(request.target)); });
      failers.push((e: Error) => { active--; reject(e); });
    }),
    onBurst: files => bursts.push(files),
    onDone: (request, _source, wasShown) => done.push({ target: request.target, shown: wasShown }),
    onError: (request, error) => errors.push(`${request.target}: ${(error as Error).message}`),
    ...overrides,
  });

  let finished = 0;
  return {
    queue, timers, started, shown, done, bursts, errors,
    get mostActive() { return mostActive; },
    targets: () => started.map(s => s.request.target),
    /** Finish the oldest scan that has not finished. */
    async finish(): Promise<void> {
      assert.ok(finished < finishers.length, "no scan is waiting to be finished: a request was dropped");
      finishers[finished++]();
      await settle();
    },
    async fail(message: string): Promise<void> {
      assert.ok(finished < failers.length, "no scan is waiting to be finished: a request was dropped");
      failers[finished++](new Error(message));
      await settle();
    },
  };
}

// ── Grouping and the newest request ──────────────────────────────────────────

test("changes to one file within the delay are one scan, and it starts when the delay is over", async () => {
  const r = rig();
  for (let i = 0; i < 3; i++) { r.queue.add(file("/work/ws/a.md"), "watch"); }
  await r.timers.advance(DELAY - 1);
  assert.equal(r.started.length, 0, "a scan started before the delay was over");
  await r.timers.advance(1);
  assert.deepEqual(r.targets(), ["/work/ws/a.md"]);
});

test("the newest request for a file is the one that runs", async () => {
  const r = rig();
  r.queue.add(file("/work/ws/a.md", "first"), "watch");
  r.queue.add(file("/work/ws/a.md", "second"), "watch");
  await r.timers.advance(DELAY);
  assert.equal(r.started.length, 1);
  assert.equal(r.started[0].request.engines, "second");
});

test("a command does not wait for the delay", async () => {
  const r = rig();
  r.queue.add(file("/work/ws/a.md"), "command");
  await settle();
  assert.deepEqual(r.targets(), ["/work/ws/a.md"]);
});

test("a path that is written differently is the same file", async () => {
  const r = rig();
  r.queue.add(file("/work/ws/docs/../a.md"), "watch");
  r.queue.add(file("/work/ws/a.md"), "watch");
  await r.timers.advance(DELAY);
  assert.equal(r.started.length, 1);
});

// ── One at a time, and nothing is dropped ────────────────────────────────────

test("a request that arrives while a scan runs is kept, and the newest for each file runs next", async () => {
  const r = rig();
  r.queue.add(file("/work/ws/a.md"), "command");
  await settle();
  r.queue.add(file("/work/ws/b.md", "old"), "save");
  r.queue.add(file("/work/ws/c.md"), "save");
  r.queue.add(file("/work/ws/b.md", "new"), "save");
  await r.timers.advance(DELAY);
  assert.deepEqual(r.targets(), ["/work/ws/a.md"], "a second scan started while the first ran");

  await r.finish();
  assert.deepEqual(r.targets(), ["/work/ws/a.md", "/work/ws/b.md"]);
  assert.equal(r.started[1].request.engines, "new");
  await r.finish();
  assert.deepEqual(r.targets(), ["/work/ws/a.md", "/work/ws/b.md", "/work/ws/c.md"]);
  await r.finish();
  assert.deepEqual(r.shown, ["/work/ws/a.md", "/work/ws/b.md", "/work/ws/c.md"]);
});

test("never more than one scan runs", async () => {
  const r = rig();
  for (let i = 0; i < 8; i++) { r.queue.add(file(`/work/ws/f${i}.md`), i % 2 ? "save" : "command"); }
  await r.timers.advance(DELAY);
  for (let i = 0; i < 8; i++) { await r.finish(); }
  assert.equal(r.started.length, 8);
  assert.equal(r.mostActive, 1);
});

test("a file that changes while it is scanned is scanned again afterwards", async () => {
  const r = rig();
  r.queue.add(file("/work/ws/a.md"), "command");
  await settle();
  r.queue.add(file("/work/ws/a.md"), "watch");
  await r.timers.advance(DELAY);
  assert.equal(r.started.length, 1);
  await r.finish();
  assert.deepEqual(r.targets(), ["/work/ws/a.md", "/work/ws/a.md"]);
});

test("a command runs before a save, and a save before the watcher", async () => {
  const r = rig();
  r.queue.add(file("/work/ws/first.md"), "command");
  await settle();
  r.queue.add(file("/work/ws/w.md"), "watch");
  r.queue.add(file("/work/ws/s.md"), "save");
  await r.timers.advance(DELAY);
  r.queue.add(file("/work/ws/c.md"), "command");
  await r.finish();
  await r.finish();
  await r.finish();
  assert.deepEqual(r.targets(), ["/work/ws/first.md", "/work/ws/c.md", "/work/ws/s.md", "/work/ws/w.md"]);
});

test("a save and a watcher event for one file are one scan, and the scan counts as a save", async () => {
  const r = rig();
  r.queue.add(file("/work/ws/a.md"), "watch");
  r.queue.add(file("/work/ws/a.md"), "save");
  r.queue.stopWatch();
  await r.timers.advance(DELAY);
  assert.deepEqual(r.targets(), ["/work/ws/a.md"]);
  assert.equal(r.started[0].source, "save");
});

test("a scan that fails does not stop the queue", async () => {
  const r = rig();
  r.queue.add(file("/work/ws/a.md"), "command");
  r.queue.add(file("/work/ws/b.md"), "command");
  await settle();
  await r.fail("the scanner broke");
  assert.deepEqual(r.errors, ["/work/ws/a.md: the scanner broke"]);
  assert.deepEqual(r.targets(), ["/work/ws/a.md", "/work/ws/b.md"]);
  await r.finish();
  assert.deepEqual(r.shown, ["/work/ws/b.md"]);
});

// ── The limit ────────────────────────────────────────────────────────────────

const over = (n: number): string[] => Array.from({ length: n }, (_, i) => `/work/ws/f${i}.md`);

test("up to the limit, the files from the watcher are scanned one by one", async () => {
  const r = rig();
  for (const t of over(LIMIT)) { r.queue.add(file(t), "watch"); }
  await r.timers.advance(DELAY);
  for (let i = 0; i < LIMIT; i++) { await r.finish(); }
  assert.equal(r.started.length, LIMIT);
  assert.deepEqual(r.bursts, []);
});

test("more files than the limit are not scanned, and are reported together", async () => {
  const r = rig();
  const targets = over(LIMIT + 1);
  for (const t of targets) { r.queue.add(file(t), "watch"); }
  await r.timers.advance(DELAY);
  assert.deepEqual(r.started, [], "a scan started above the limit");
  assert.deepEqual(r.bursts, [targets]);
  assert.equal(r.queue.waiting, 0);
});

test("no scan of a folder is ever started above the limit", async () => {
  const r = rig();
  for (const t of over(LIMIT * 10)) { r.queue.add(file(t), "watch"); }
  await r.timers.advance(DELAY * 3);
  assert.deepEqual(r.started, []);
  assert.equal(r.bursts.flat().length, LIMIT * 10);
});

test("a file over the limit that a save also asked for is still scanned", async () => {
  const r = rig();
  const targets = over(LIMIT + 2);
  for (const t of targets) { r.queue.add(file(t), "watch"); }
  r.queue.add(file(targets[0]), "save");
  await r.timers.advance(DELAY);
  assert.deepEqual(r.targets(), [targets[0]]);
  assert.deepEqual(r.bursts, [targets.slice(1)]);
});

test("saves and commands are not counted toward the limit, and are never dropped by it", async () => {
  const r = rig();
  for (let i = 0; i < LIMIT * 2; i++) { r.queue.add(file(`/work/ws/s${i}.md`), "save"); }
  r.queue.add(file("/work/ws/c.md"), "command");
  await r.timers.advance(DELAY);
  for (let i = 0; i < LIMIT * 2 + 1; i++) { await r.finish(); }
  assert.equal(r.started.length, LIMIT * 2 + 1);
  assert.deepEqual(r.bursts, []);
});

test("a change after a burst is scanned as usual", async () => {
  const r = rig();
  for (const t of over(LIMIT + 1)) { r.queue.add(file(t), "watch"); }
  await r.timers.advance(DELAY);
  r.queue.add(file("/work/ws/after.md"), "watch");
  await r.timers.advance(DELAY);
  assert.deepEqual(r.targets(), ["/work/ws/after.md"]);
  assert.equal(r.bursts.length, 1);
});

test("files that wait while a scan runs count toward the limit", async () => {
  const r = rig();
  r.queue.add(file("/work/ws/running.md"), "command");
  await settle();
  const targets = over(LIMIT + 1);
  for (const t of targets.slice(0, 2)) { r.queue.add(file(t), "watch"); }
  await r.timers.advance(DELAY);
  assert.deepEqual(r.bursts, [], "two files are not a burst");
  for (const t of targets.slice(2)) { r.queue.add(file(t), "watch"); }
  await r.timers.advance(DELAY);
  assert.deepEqual(r.bursts, [targets]);
  await r.finish();
  assert.deepEqual(r.targets(), ["/work/ws/running.md"]);
});

// ── Deleted files ────────────────────────────────────────────────────────────

test("a scan that waits for a deleted file is dropped", async () => {
  const r = rig();
  r.queue.add(file("/work/ws/running.md"), "command");
  await settle();
  r.queue.add(file("/work/ws/a.md"), "save");
  await r.timers.advance(DELAY);
  r.queue.add(file("/work/ws/b.md"), "save");
  r.queue.remove("/work/ws/a.md");
  r.queue.remove("/work/ws/b.md");
  await r.timers.advance(DELAY);
  await r.finish();
  assert.deepEqual(r.targets(), ["/work/ws/running.md"]);
});

test("a deleted folder drops the waiting scans below it, and no others", async () => {
  const r = rig();
  r.queue.add(file("/work/ws/running.md"), "command");
  await settle();
  r.queue.add(file("/work/ws/docs/a.md"), "save");
  r.queue.add(file("/work/ws/docs2/b.md"), "save");
  await r.timers.advance(DELAY);
  r.queue.remove("/work/ws/docs");
  await r.finish();
  assert.deepEqual(r.targets(), ["/work/ws/running.md", "/work/ws/docs2/b.md"]);
});

test("the result of a scan of a file that was deleted meanwhile is not shown", async () => {
  const r = rig();
  r.queue.add(file("/work/ws/a.md"), "command");
  await settle();
  r.queue.remove("/work/ws/a.md");
  await r.finish();
  assert.deepEqual(r.shown, []);
  assert.deepEqual(r.done, [{ target: "/work/ws/a.md", shown: false }]);
});

test("a path deleted while a scan runs is reported after the result of that scan is shown", async () => {
  const events: string[] = [];
  const r = rig({ onRemoved: paths => events.push(`removed ${paths.join(",")}`) });
  r.queue.add(ROOT, "command");
  await settle();
  r.queue.remove("/work/ws/gone.md");
  r.queue.remove("/work/ws/docs");
  assert.deepEqual(events, [], "reported before the scan was over");
  await r.finish();
  assert.deepEqual(r.shown, ["/work/ws"], "the folder scan was not shown");
  assert.deepEqual(events, ["removed /work/ws/gone.md,/work/ws/docs"]);
});

test("a file that is deleted and made again is scanned", async () => {
  const r = rig();
  r.queue.add(file("/work/ws/a.md"), "watch");
  r.queue.remove("/work/ws/a.md");
  r.queue.add(file("/work/ws/a.md"), "watch");
  await r.timers.advance(DELAY);
  assert.deepEqual(r.targets(), ["/work/ws/a.md"]);
});

// ── Stopping ─────────────────────────────────────────────────────────────────

test("stopping the watcher drops what the watcher asked for and keeps saves and commands", async () => {
  const r = rig();
  r.queue.add(file("/work/ws/running.md"), "command");
  await settle();
  r.queue.add(file("/work/ws/w1.md"), "watch");
  r.queue.add(file("/work/ws/w2.md"), "watch");
  r.queue.add(file("/work/ws/s.md"), "save");
  await r.timers.advance(DELAY);
  r.queue.add(file("/work/ws/w3.md"), "watch");
  r.queue.add(file("/work/ws/c.md"), "command");

  r.queue.stopWatch();
  await r.timers.advance(DELAY * 4);
  await r.finish();
  await r.finish();
  await r.finish();
  assert.deepEqual(r.targets(), ["/work/ws/running.md", "/work/ws/c.md", "/work/ws/s.md"]);
});

test("the result of a scan that the watcher asked for is not shown after the watcher is stopped", async () => {
  const r = rig();
  r.queue.add(file("/work/ws/a.md"), "watch");
  await r.timers.advance(DELAY);
  assert.equal(r.started.length, 1);
  r.queue.stopWatch();
  await r.finish();
  assert.deepEqual(r.shown, []);
  assert.deepEqual(r.done, [{ target: "/work/ws/a.md", shown: false }]);
});

test("stopping the watcher leaves a running scan that a person asked for to show its result", async () => {
  const r = rig();
  r.queue.add(file("/work/ws/a.md"), "save");
  await r.timers.advance(DELAY);
  r.queue.stopWatch();
  await r.finish();
  assert.deepEqual(r.shown, ["/work/ws/a.md"]);
});

test("stopping everything drops every waiting scan and the timer", async () => {
  const r = rig();
  r.queue.add(file("/work/ws/running.md"), "command");
  await settle();
  r.queue.add(file("/work/ws/w.md"), "watch");
  r.queue.add(file("/work/ws/s.md"), "save");
  r.queue.add(file("/work/ws/c.md"), "command");
  r.queue.stopAll();
  assert.equal(r.timers.pending, 0, "a timer is still set");
  await r.timers.advance(DELAY * 4);
  await r.finish();
  assert.deepEqual(r.targets(), ["/work/ws/running.md"]);
  assert.deepEqual(r.shown, []);
});
