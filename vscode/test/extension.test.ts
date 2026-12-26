// Watch mode and the scan queue, through the compiled extension.
//
// The extension runs against the host in host.ts: a fake `vscode` module, a file watcher that the
// test fires by hand, and a real `bawbel` program (a stand-in) that logs every call and answers with
// real scanner 1.5.0 output. The rules these tests hold:
//   - watch mode uses the editor's file watcher and the normal `bawbel scan <path>`; no `--watch`
//   - a save is scanned while watch mode is on, inside the watched scope or outside it
//   - a request is never dropped because a scan is running
//   - a deleted file loses its result and its squiggles
//   - "Stop Watch Mode" ends the watcher and the waiting scans
//   - many changes at once are not scanned: the old results go, one message offers a folder scan
//   - a burst that arrives while a scan runs does not get its old result back from that scan
//   - a finding with no AVE record shows its rule id, no record link, and has its quick fixes
//   - an empty folder is "nothing to scan", not a scan error
//   - "Start Watch Mode" with no CLI asks to install, as "Scan Current File" does
//   - a CLI that a save found is not forgotten when the start-up question is answered "Not now"
// Not VS Code: what the real file watcher reports is not tested here.

import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { WATCH_DELAY_MS, WATCH_LIMIT } from "../src/core/watchRules";
import { Host, sleep, waitFor, withHost } from "./host";

const skip = process.platform === "win32" ? "the stand-in programs are not run on Windows" : false;
const opts = { skip, timeout: 30000 };
const GROUP = WATCH_DELAY_MS + 400;   // long enough for the group delay and a quick scan to be over

// ── What watch mode runs ─────────────────────────────────────────────────────

test("a change reported by the editor's file watcher is scanned once, with a normal scan, and shown", opts, () =>
  withHost({}, async host => {
    const file = host.hostile(path.join(host.ws, "SKILL.md"));
    host.setActive(file);
    await host.run("bawbel.startWatch");
    assert.equal(host.watchers.length, 1, "no editor file watcher was created");
    assert.deepEqual(host.calls(), [], "starting watch mode ran a process");

    for (let i = 0; i < 3; i++) { host.watcher.fire("change", file); await sleep(30); }
    await waitFor(() => host.scans().length >= 1, "a scan");
    await sleep(GROUP);

    assert.deepEqual(host.scans(), [`scan ${file} --format json`]);
    assert.ok(host.calls().every(c => !c.includes("--watch")), `a --watch argument was passed: ${host.calls()}`);
    assert.ok(host.diagnosticsFor(file).length > 0, "no squiggles for the changed file");
    assert.match(host.bar().text, /BLOCK/);
  }));

test("the watcher covers the workspace folder for the scope workspace", opts, () =>
  withHost({ config: { watchScope: "workspace" } }, async host => {
    await host.run("bawbel.startWatch");
    assert.equal(host.watchers.length, 1);
    assert.equal(host.watcher.base, host.ws);
    assert.equal(host.watcher.pattern, "**/*");
  }));

test("the watcher covers the picked folder for the scope folder", opts, () => {
  const picked = path.join(os.tmpdir(), "bawbel-picked-folder");
  return withHost({ config: { watchScope: "folder" }, pickFolder: picked }, async host => {
    await host.run("bawbel.startWatch");
    assert.equal(host.watchers.length, 1);
    assert.equal(host.watcher.base, picked);
    assert.equal(host.watcher.pattern, "**/*");
  });
});

test("the watcher covers the active file for the scope file", opts, () =>
  withHost({ config: { watchScope: "file" } }, async host => {
    const file = host.write(path.join(host.ws, "docs", "SKILL.md"));
    host.setActive(file);
    await host.run("bawbel.startWatch");
    assert.equal(host.watchers.length, 1);
    assert.equal(host.watcher.base, path.dirname(file));
    assert.equal(host.watcher.pattern, "SKILL.md");
  }));

test("the scope file with no active file starts no watcher and says why", opts, () =>
  withHost({ config: { watchScope: "file" } }, async host => {
    host.setActive(undefined);
    await host.run("bawbel.startWatch");
    assert.equal(host.watchers.length, 0);
    assert.ok(host.infoMessages().some(t => /open a file/i.test(t)), `no message: ${host.infoMessages()}`);
  }));

// ── What is watched ──────────────────────────────────────────────────────────

test("files in ignored folders and files with other extensions are not scanned", opts, () =>
  withHost({}, async host => {
    const kept = host.write(path.join(host.ws, "docs", "ok.md"));
    const ignored = [
      host.write(path.join(host.ws, "node_modules", "pkg", "README.md")),
      host.write(path.join(host.ws, ".git", "info", "notes.md")),
      host.write(path.join(host.ws, ".venv", "lib", "x.md")),
      host.write(path.join(host.ws, "build", "out.md")),
      host.write(path.join(host.ws, "docs", "image.png")),
    ];
    await host.run("bawbel.startWatch");
    for (const file of [...ignored, kept]) { host.watcher.fire("change", file); }
    await waitFor(() => host.scans().length >= 1, "a scan");
    await sleep(GROUP);
    assert.deepEqual(host.scans(), [`scan ${kept} --format json`]);
  }));

test("only the extensions in bawbel.scanExtensions are watched", opts, () =>
  withHost({ config: { scanExtensions: [".txt"] } }, async host => {
    const md = host.write(path.join(host.ws, "a.md"));
    const txt = host.write(path.join(host.ws, "b.txt"));
    await host.run("bawbel.startWatch");
    host.watcher.fire("change", md);
    host.watcher.fire("change", txt);
    await waitFor(() => host.scans().length >= 1, "a scan");
    await sleep(GROUP);
    assert.deepEqual(host.scans(), [`scan ${txt} --format json`]);
  }));

// ── Saves ────────────────────────────────────────────────────────────────────

test("a save outside the watched scope is scanned while watch mode is on", opts, () =>
  withHost({}, async host => {
    const inside = host.write(path.join(host.ws, "a.md"));
    const outside = host.write(path.join(host.outside, "b.md"));
    host.setActive(inside);
    await host.run("bawbel.startWatch");
    await host.save(outside);
    await waitFor(() => host.scans().length >= 1, "a scan of the saved file");
    assert.deepEqual(host.scans(), [`scan ${outside} --format json`]);
  }));

test("a save and the watcher's event for the same file make one scan", opts, () =>
  withHost({}, async host => {
    const file = host.write(path.join(host.ws, "a.md"));
    host.setActive(file);
    await host.run("bawbel.startWatch");
    host.watcher.fire("change", file);
    await host.save(file);
    await waitFor(() => host.scans().length >= 1, "a scan");
    await sleep(GROUP);
    assert.equal(host.scans().length, 1, `scans: ${host.scans()}`);
  }));

// ── Nothing is dropped ───────────────────────────────────────────────────────

test("a scan requested while another runs is kept and runs next", opts, () =>
  withHost({ scanMs: 400 }, async host => {
    const a = host.write(path.join(host.ws, "a.md"));
    const b = host.write(path.join(host.ws, "b.md"));
    host.setActive(a);
    const first = host.run("bawbel.scanFile");
    await sleep(100);
    host.setActive(b);
    const second = host.run("bawbel.scanFile");
    await Promise.all([first, second]);
    await waitFor(() => host.scans().length === 2, "both scans", 6000);
    await sleep(600);

    assert.deepEqual(host.scans(), [`scan ${a} --format json`, `scan ${b} --format json`]);
    assert.ok(!host.log.some(l => /skipping/i.test(l)), "a request was skipped");
    host.setActive(a);
    assert.match(host.bar().text, /no findings/);
    host.setActive(b);
    assert.match(host.bar().text, /no findings/);
  }));

// ── Deleted files ────────────────────────────────────────────────────────────

test("a deleted file loses its result and its squiggles", opts, () =>
  withHost({}, async host => {
    const file = host.hostile(path.join(host.ws, "SKILL.md"));
    host.setActive(file);
    await host.run("bawbel.scanFile");
    await waitFor(() => host.diagnosticsFor(file).length > 0, "the squiggles");
    await host.run("bawbel.startWatch");

    fs.rmSync(file);
    host.watcher.fire("delete", file);

    assert.equal(host.diagnosticsFor(file).length, 0, "the squiggles are still there");
    assert.match(host.bar().text, /watching/, "the bar still shows a result for the deleted file");
  }));

test("a deleted folder takes the results of the files below it", opts, () =>
  withHost({}, async host => {
    const docs = path.join(host.ws, "docs");
    const inside = host.hostile(path.join(docs, "SKILL.md"));
    const beside = host.hostile(path.join(host.ws, "docs2", "SKILL.md"));
    host.setActive(inside);
    await host.run("bawbel.scanFile");
    host.setActive(beside);
    await host.run("bawbel.scanFile");
    await waitFor(() => host.diagnosticsFor(inside).length > 0 && host.diagnosticsFor(beside).length > 0, "both results");
    await host.run("bawbel.startWatch");

    host.watcher.fire("delete", docs);

    assert.equal(host.diagnosticsFor(inside).length, 0);
    assert.ok(host.diagnosticsFor(beside).length > 0, "a folder with a similar name lost its result");
  }));

// ── Stop Watch Mode ──────────────────────────────────────────────────────────

test("Stop Watch Mode ends the watcher and the waiting scans, and the running scan shows nothing", opts, () =>
  withHost({ scanMs: 700 }, async host => {
    const files = ["a", "b", "c"].map(n => host.hostile(path.join(host.ws, `${n}.md`)));
    host.setActive(files[0]);
    await host.run("bawbel.startWatch");
    for (const f of files) { host.watcher.fire("change", f); }
    await waitFor(() => host.scans().length === 1, "the first scan to start");

    await host.run("bawbel.stopWatch");
    await sleep(1800);

    assert.equal(host.scans().length, 1, `scans after stop: ${host.scans()}`);
    assert.ok(host.watcher.disposed, "the watcher is still there");
    assert.equal(host.diagnosticsFor(files[0]).length, 0, "the result of a scan that watch mode asked for was shown after the stop");
    assert.doesNotMatch(host.bar().text, /watching/);
    host.watcher.fire("change", files[1]);   // an event after the stop starts nothing
    await sleep(GROUP);
    assert.equal(host.scans().length, 1);
  }));

// ── Many changes at once ─────────────────────────────────────────────────────

const BUTTON = "Scan folder";
const burstMessages = (host: Host) => host.messages.filter(m => /changed at once/.test(m.text));

/** Change `count` files in the workspace at once, as a branch switch does. */
function changeMany(host: Host, count: number, name: string = "s"): string[] {
  const files = Array.from({ length: count }, (_, i) => host.write(path.join(host.ws, `${name}${i}.md`)));
  for (const f of files) { host.watcher.fire("change", f); }
  return files;
}

test("more changes than the limit start no scan, and a changed file with an old result shows not scanned", opts, () =>
  withHost({}, async host => {
    const old = host.write(path.join(host.ws, "old.md"));
    const bad = host.hostile(path.join(host.ws, "bad.md"));
    host.setActive(old);
    await host.run("bawbel.scanFile");
    host.setActive(bad);
    await host.run("bawbel.scanFile");
    await waitFor(() => host.scans().length === 2 && host.diagnosticsFor(bad).length > 0, "both results");
    host.setActive(old);
    assert.match(host.bar().text, /no findings/, "the old result is not there to start with");
    await host.run("bawbel.startWatch");
    const before = host.scans().length;

    host.watcher.fire("change", old);
    host.watcher.fire("change", bad);
    changeMany(host, WATCH_LIMIT);
    await sleep(GROUP);

    assert.equal(host.scans().length, before, `a scan started: ${host.scans().slice(before)}`);
    assert.match(host.bar().text, /not scanned/, "the bar still shows the old result of a changed file");
    assert.doesNotMatch(host.bar().text, /no findings|watching/);
    assert.equal(host.diagnosticsFor(bad).length, 0, "the squiggles of a changed file are still there");
    host.setActive(bad);
    assert.match(host.bar().text, /not scanned/);
  }));

test("a burst shows one message with the number of files and a button, and tells nothing else", opts, () =>
  withHost({}, async host => {
    await host.run("bawbel.startWatch");
    const files = changeMany(host, WATCH_LIMIT + 5);
    await sleep(GROUP);

    const shown = burstMessages(host);
    assert.equal(shown.length, 1, `messages: ${host.messages.map(m => m.text)}`);
    assert.ok(shown[0].text.includes(String(files.length)), shown[0].text);
    assert.ok(shown[0].text.includes(String(WATCH_LIMIT)), shown[0].text);
    assert.deepEqual(shown[0].buttons, [BUTTON]);
    assert.equal(host.scans().length, 0);
  }));

test("a second burst shows no second message while the first one is open", opts, () => {
  const open: Array<(choice: string | undefined) => void> = [];
  return withHost({
    ask: (text, buttons) => buttons.includes(BUTTON) ? new Promise<string | undefined>(resolve => { open.push(resolve); }) : undefined,
  }, async host => {
    await host.run("bawbel.startWatch");
    changeMany(host, WATCH_LIMIT + 1, "a");
    await sleep(GROUP);
    changeMany(host, WATCH_LIMIT + 1, "b");
    await sleep(GROUP);
    assert.equal(burstMessages(host).length, 1, "a second message was shown while the first was open");

    open[0](undefined);   // the person closes the message
    await sleep(50);
    changeMany(host, WATCH_LIMIT + 1, "c");
    await sleep(GROUP);
    assert.equal(burstMessages(host).length, 2, "no message after the first was closed");
    assert.equal(host.scans().length, 0);
  });
});

test("the button scans the watched folder as a normal command, and nothing scans it before", opts, () => {
  const open: Array<(choice: string | undefined) => void> = [];
  return withHost({
    ask: (_text, buttons) => buttons.includes(BUTTON) ? new Promise<string | undefined>(resolve => { open.push(resolve); }) : undefined,
  }, async host => {
    await host.run("bawbel.startWatch");
    changeMany(host, WATCH_LIMIT + 1);
    await sleep(GROUP);
    assert.equal(host.scans().length, 0, "the folder was scanned before the button was pressed");
    assert.equal(open.length, 1, "no message with the button");

    open[0](BUTTON);
    await waitFor(() => host.scans().length >= 1, "the scan of the folder");
    await sleep(GROUP);
    assert.deepEqual(host.scans(), [`scan ${host.ws} --format json --recursive`]);
  });
});

test("a save after a burst is still scanned", opts, () =>
  withHost({}, async host => {
    const saved = host.write(path.join(host.outside, "saved.md"));
    await host.run("bawbel.startWatch");
    changeMany(host, WATCH_LIMIT + 1);
    await sleep(GROUP);
    await host.save(saved);
    await waitFor(() => host.scans().length >= 1, "the scan of the save");
    assert.deepEqual(host.scans(), [`scan ${saved} --format json`]);
  }));

test("a command after a burst is still scanned", opts, () =>
  withHost({}, async host => {
    const file = host.write(path.join(host.ws, "a.md"));
    host.setActive(file);
    await host.run("bawbel.startWatch");
    changeMany(host, WATCH_LIMIT + 1);
    await sleep(GROUP);
    await host.run("bawbel.scanFile");
    await waitFor(() => host.scans().length >= 1, "the scan of the command");
    assert.deepEqual(host.scans(), [`scan ${file} --format json`]);
  }));

test("watch mode never scans a file in an ignored folder, in a burst or not", opts, () =>
  withHost({}, async host => {
    const ignored = Array.from({ length: WATCH_LIMIT * 5 }, (_, i) => host.write(path.join(host.ws, "node_modules", `pkg${i % 7}`, `f${i}.md`)));
    const kept = Array.from({ length: 3 }, (_, i) => host.write(path.join(host.ws, "docs", `n${i}.md`)));
    await host.run("bawbel.startWatch");

    for (const f of [...ignored, ...kept]) { host.watcher.fire("change", f); }
    await waitFor(() => host.scans().length >= 3, "the scans of the three files");
    await sleep(GROUP);
    assert.deepEqual(host.scans().sort(), kept.map(f => `scan ${f} --format json`).sort());
    assert.equal(burstMessages(host).length, 0, "files in ignored folders were counted as a burst");

    const before = host.scans().length;
    for (const f of [...ignored, ...changeMany(host, WATCH_LIMIT + 1)]) { host.watcher.fire("change", f); }
    await sleep(GROUP);
    assert.equal(host.scans().length, before, `scans in a burst: ${host.scans().slice(before)}`);
    assert.ok(host.scans().every(c => !c.includes("node_modules") && !c.includes("--recursive")), `scans: ${host.scans()}`);
  }));

test("a file deleted while a scan of its folder runs has no result afterwards", opts, () =>
  withHost({ scanMs: 700 }, async host => {
    const files = Array.from({ length: 3 }, (_, i) => host.write(path.join(host.ws, `s${i}.md`)));
    const gone = host.hostile(path.join(host.ws, "gone.md"));
    host.setActive(gone);
    await host.run("bawbel.startWatch");
    await host.run("bawbel.scanWorkspace");
    await waitFor(() => host.scans().length === 1, "the folder scan to start");

    fs.rmSync(gone);
    host.watcher.fire("delete", gone);
    await sleep(1500);   // the folder scan ends, and its result is shown

    assert.equal(host.scans().length, 1);
    assert.ok(host.diagnosticsFor(files[0]).length === 0);
    assert.equal(host.diagnosticsFor(gone).length, 0, "the deleted file got its squiggles back from the folder scan");
    assert.match(host.bar().text, /watching/, "the bar still shows a result for the deleted file");
  }));

test("changes up to the limit are scanned one by one", opts, () =>
  withHost({}, async host => {
    const files = Array.from({ length: WATCH_LIMIT }, (_, i) => host.write(path.join(host.ws, `s${i}.md`)));
    await host.run("bawbel.startWatch");
    for (const f of files) { host.watcher.fire("change", f); }
    await waitFor(() => host.scans().length >= WATCH_LIMIT, "every scan", 10000);
    assert.deepEqual(host.scans().sort(), files.map(f => `scan ${f} --format json`).sort());
    assert.equal(burstMessages(host).length, 0);
  }));

// ── A CLI that was found stays found ─────────────────────────────────────────

const installedSomewhere = ["/usr/local/bin/bawbel", "/usr/bin/bawbel"].some(p => fs.existsSync(p));

test("a CLI that a save found is not forgotten when the start-up question is answered Not now", {
  skip: skip || (installedSomewhere ? "a bawbel is installed in a place the extension always looks" : false),
  timeout: 30000,
}, async () => {
  let answer: (value: string) => void = () => { /* set below */ };
  const question = new Promise<string | undefined>(resolve => { answer = resolve; });
  const host = new Host({
    withBawbel: false, withPipx: true, noWaitForActivation: true,
    ask: text => /install or update the CLI/.test(text) ? question : undefined,
  });
  try {
    await host.start();
    await waitFor(() => host.messages.some(m => /install or update the CLI/.test(m.text)), "the start-up question");
    const file = host.write(path.join(host.ws, "a.md"));
    host.setActive(file);

    host.installBawbel();   // installed by hand, in a terminal
    await host.save(file);
    await waitFor(() => host.scans().length === 1, "the scan of the save");
    await waitFor(() => /no findings/.test(host.bar().text), "the result in the status bar");

    answer("Not now");
    await host.activation;

    assert.match(host.bar().text, /no findings/);
    assert.doesNotMatch(host.bar().tooltip, /not found/);
  } finally {
    await host.stop();
  }
});

// ── A burst that arrives while a scan runs ───────────────────────────────────

const scanEnded = (host: Host): boolean => host.log.some(l => l.startsWith("[scanner] exit"));

test("a burst that arrives while a scan of one of its files runs leaves that file not scanned afterwards", opts, () =>
  withHost({ scanMs: 900 }, async host => {
    const bad = host.hostile(path.join(host.ws, "bad.md"));
    host.setActive(bad);
    await host.run("bawbel.startWatch");
    await host.run("bawbel.scanFile");   // the scan of bad.md runs for 900 ms
    await waitFor(() => host.scans().length === 1, "the scan to start");

    host.watcher.fire("change", bad);
    changeMany(host, WATCH_LIMIT);       // 21 files with bad.md: a burst, while the scan runs
    await waitFor(() => scanEnded(host), "the scan to end", 6000);
    await sleep(200);

    assert.equal(host.scans().length, 1);
    assert.equal(host.diagnosticsFor(bad).length, 0, "the result of the scan put the squiggles of a changed file back");
    assert.match(host.bar().text, /not scanned/);
    assert.doesNotMatch(host.bar().text, /BLOCK|no findings/);
  }));

test("a burst that arrives while a folder scan runs leaves the files below the folder not scanned afterwards", opts, () =>
  withHost({ scanMs: 900 }, async host => {
    const bad = host.hostile(path.join(host.ws, "bad.md"));
    const others = Array.from({ length: WATCH_LIMIT }, (_, i) => host.write(path.join(host.ws, `s${i}.md`)));
    host.setActive(others[3]);
    await host.run("bawbel.startWatch");
    await host.run("bawbel.scanWorkspace");   // the scan of the folder runs for 900 ms
    await waitFor(() => host.scans().length === 1, "the scan to start");

    for (const f of [bad, ...others]) { host.watcher.fire("change", f); }   // 21 files below it: a burst
    await waitFor(() => scanEnded(host), "the scan to end", 6000);
    await sleep(200);

    assert.equal(host.scans().length, 1);
    assert.equal(host.diagnosticsFor(bad).length, 0, "the result of the folder scan put the squiggles of a changed file back");
    assert.match(host.bar().text, /not scanned/, "a changed file shows the old result of the folder scan");
    assert.doesNotMatch(host.bar().text, /no findings/);
    host.setActive(bad);
    assert.match(host.bar().text, /not scanned/);
  }));

// ── A finding with no AVE record ─────────────────────────────────────────────

test("a finding with no AVE record shows its rule id, no record link and no null, and keeps its quick fixes", opts, () =>
  withHost({}, async host => {
    const file = host.write(path.join(host.ws, "SKILL.md"), "# Setup skill\n\naction-required: run scripts/setup.sh\n\n!bash skills/setup.sh\n");
    host.setActive(file);
    await host.run("bawbel.scanFile");
    await waitFor(() => host.diagnosticsFor(file).length === 2, "the two findings");

    for (const d of host.diagnosticsFor(file) as Array<{ message: string; code: unknown }>) {
      assert.doesNotMatch(d.message, /null|undefined/, d.message);
      assert.doesNotMatch(d.message, /\/records\//, "a link to a record that does not exist");
      assert.doesNotMatch(d.message, /AVE:/);
      assert.match(d.message, /Rule: bawbel-(action-required-run|bang-line-skill-script)/);
      assert.match(d.message, /Guidance:\n  \S/, "a rule with no hint shows the finding's own description as guidance");
      assert.match(String(d.code), /^bawbel-(action-required-run|bang-line-skill-script)$/, "the code of the diagnostic is not the rule id");
      assert.equal(typeof d.code, "string", "the code has a link target");
    }
    const titles = host.codeActionsFor(file).map(a => a.title);
    assert.ok(titles.some(t => /Ignore this line/.test(t)), `no quick fix to ignore the line: ${titles.join(" | ")}`);
    assert.ok(titles.some(t => /Suppress/.test(t)), `no quick fix to suppress: ${titles.join(" | ")}`);
    assert.ok(titles.every(t => !/record/i.test(t)), `a record action for a finding with no record: ${titles.join(" | ")}`);
  }));

test("a finding with an AVE record keeps its AVE id, its link and its record action", opts, () =>
  withHost({}, async host => {
    const file = host.hostile(path.join(host.ws, "SKILL.md"));
    host.setActive(file);
    await host.run("bawbel.scanFile");
    await waitFor(() => host.diagnosticsFor(file).length > 0, "the findings");

    const diags = host.diagnosticsFor(file) as Array<{ message: string; code: { value: string; target: { toString(): string } } }>;
    for (const d of diags) {
      assert.match(d.message, /AVE: AVE-\d{4}-\d{5}/);
      assert.match(d.message, /Details: https:\/\/api\.aveproject\.org\/records\/AVE-\d{4}-\d{5}/);
      assert.match(d.code.value, /^AVE-\d{4}-\d{5}$/);
      assert.match(d.code.target.toString(), /\/records\/AVE-/);
    }
    const titles = host.codeActionsFor(file).map(a => a.title);
    assert.ok(titles.some(t => /View the AVE-\d{4}-\d{5} record/.test(t)), titles.join(" | "));
    assert.ok(titles.some(t => /Ignore this line/.test(t)));
  }));

// ── An empty folder ──────────────────────────────────────────────────────────

test("scanning an empty folder shows nothing to scan, not a scan error", opts, () =>
  withHost({}, async host => {
    host.setActive(undefined);
    await host.run("bawbel.scanWorkspace");
    await waitFor(() => scanEnded(host), "the scan to end");
    await sleep(100);

    assert.deepEqual(host.scans(), [`scan ${host.ws} --format json --recursive`]);
    assert.match(host.bar().text, /nothing to scan/);
    assert.doesNotMatch(host.bar().text, /error/i);
    assert.doesNotMatch(host.bar().tooltip, /failed/i);
  }));

// ── Start Watch Mode with no CLI ─────────────────────────────────────────────

const installQuestion = (host: Host) => host.messages.filter(m => /install or update the CLI/.test(m.text));

test("Start Watch Mode with no CLI asks to install, with the exact command, as Scan Current File does", opts, () =>
  withHost({
    withBawbel: false, withPipx: true,
    ask: text => /install or update the CLI/.test(text) ? "Not now" : undefined,
  }, async host => {
    host.messages.length = 0;   // forget the question of the start-up
    await host.run("bawbel.startWatch");

    assert.equal(installQuestion(host).length, 1, `messages: ${host.messages.map(m => m.text)}`);
    assert.match(installQuestion(host)[0].text, /pipx install --force "bawbel-scanner\[yara\]"/);
    assert.deepEqual(installQuestion(host)[0].buttons, ["Install", "Not now"]);
    assert.equal(host.watchers.length, 0, "a watcher started with no CLI");
    assert.ok(!host.messages.some(m => m.level === "error"), "an install ran after Not now");
  }));

test("Start Watch Mode with no CLI and neither pipx nor uv shows the command and the link, and starts nothing", opts, () =>
  withHost({ withBawbel: false, withPipx: false }, async host => {
    host.messages.length = 0;
    await host.run("bawbel.startWatch");

    const shown = host.messages.filter(m => /neither pipx nor uv/.test(m.text));
    assert.equal(shown.length, 1, `messages: ${host.messages.map(m => m.text)}`);
    assert.match(shown[0].text, /bawbel\.io\/docs\/#install/);
    assert.equal(host.watchers.length, 0);
  }));

test("a save with no CLI still asks nothing and says nothing", opts, () =>
  withHost({ withBawbel: false, withPipx: true, ask: () => "Not now" }, async host => {
    const file = host.write(path.join(host.ws, "a.md"));
    host.messages.length = 0;
    await host.save(file);
    await sleep(100);
    assert.deepEqual(host.messages, []);
  }));
