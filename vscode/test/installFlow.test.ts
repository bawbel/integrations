// Who may ask to install the CLI, and what is said while a question is open or an install runs.
// Pure module: no VS Code host needed. Run with `npm test`.
//
// The rule: a scan on save never asks and never says anything about installing. Only a command the
// person starts, or the start-up check, may ask. "An install is already running" is said only
// while the install command runs; a question that is still open is called that.
//
// The ports are fakes. Where a test needs a message "left open", the fake returns a promise that the
// test settles later, as VS Code does when a person has not answered. The version output that the
// check after the install reads is real `bawbel version` output (see fixtures.ts).

import { test } from "node:test";
import assert from "node:assert/strict";
import { InstallPlan, checkEngines, installPlan } from "../src/core/install";
import { InstallFlow, InstallPorts } from "../src/core/installFlow";
import { fixture } from "./fixtures";

const BAWBEL = "/home/user/.local/bin/bawbel";

interface Deferred<T> { promise: Promise<T>; settle(value: T): void; }

function deferred<T>(): Deferred<T> {
  let settle!: (value: T) => void;
  const promise = new Promise<T>(resolve => { settle = resolve; });
  return { promise, settle };
}

type Held = "detect" | "ask" | "manual" | "run";

interface Options {
  tools?: { pipx: boolean; uv: boolean };
  hold?:  Held[];                       // these ports stay open until the test settles them
  yes?:   boolean;                      // the answer to the question when it is not held
  runOk?: boolean;
  found?: string | null;
  engines?: string;                     // a fixture of `bawbel version`
}

function rig(options: Options = {}) {
  const tools = options.tools ?? { pipx: true, uv: false };
  const hold  = options.hold ?? [];
  const open = {
    detect: deferred<InstallPlan | null>(),
    ask:    deferred<boolean>(),
    manual: deferred<void>(),
    run:    deferred<boolean>(),
  };
  const calls = { detect: 0, ask: 0, manual: 0, run: 0, find: 0, engines: 0, installing: 0, changed: 0 };
  const told: Array<{ level: string; text: string }> = [];
  const questions: string[] = [];

  const ports: InstallPorts = {
    detect()  { calls.detect++; return hold.includes("detect") ? open.detect.promise : Promise.resolve(installPlan(tools)); },
    ask(q)    { calls.ask++; questions.push(q); return hold.includes("ask") ? open.ask.promise : Promise.resolve(options.yes ?? true); },
    showManual() { calls.manual++; return hold.includes("manual") ? open.manual.promise : Promise.resolve(); },
    run()     { calls.run++; return hold.includes("run") ? open.run.promise : Promise.resolve(options.runOk ?? true); },
    find()    { calls.find++; return Promise.resolve(options.found === undefined ? BAWBEL : options.found); },
    engines() { calls.engines++; return Promise.resolve(checkEngines(fixture("scanner-1.5.0", options.engines ?? "version-yara"))); },
    tell(level, text) { told.push({ level, text }); },
    installing() { calls.installing++; },
    changed()    { calls.changed++; },
  };
  return { flow: new InstallFlow(ports), open, calls, told, questions };
}

/** Let the pending steps of a request run up to the next port that is held open. */
async function settleSteps(): Promise<void> {
  for (let i = 0; i < 5; i++) { await new Promise<void>(resolve => setImmediate(resolve)); }
}

const TOOLS = [
  { name: "with pipx",            tools: { pipx: true,  uv: false }, held: "ask"    as Held },
  { name: "with neither tool",    tools: { pipx: false, uv: false }, held: "manual" as Held },
];

// ── A scan on save never asks, and never says anything ───────────────────────

for (const c of TOOLS) {
  test(`no CLI and the first message left open, ${c.name}: three saves show no new message`, async () => {
    const r = rig({ tools: c.tools, hold: [c.held] });
    const startUp = r.flow.request(true);
    await settleSteps();
    assert.equal(r.flow.phase, "asking");

    for (let i = 0; i < 3; i++) { assert.equal(await r.flow.request(false), null); }

    assert.deepEqual(r.told, [], "a save said something");
    assert.equal(r.calls.ask + r.calls.manual, 1, "a save opened a second message");
    assert.equal(r.calls.detect, 1, "a save looked for pipx or uv again");
    assert.equal(r.calls.run, 0);

    r.open.ask.settle(false);
    r.open.manual.settle();
    assert.equal(await startUp, null);
  });

  test(`after Not now, ${c.name}: saves do not ask again`, async () => {
    const r = rig({ tools: c.tools, yes: false });
    assert.equal(await r.flow.request(true), null);
    assert.equal(r.calls.ask + r.calls.manual, 1);

    for (let i = 0; i < 3; i++) { assert.equal(await r.flow.request(false), null); }

    assert.equal(r.calls.ask + r.calls.manual, 1, "a save asked again after Not now");
    assert.equal(r.calls.detect, 1);
    assert.equal(r.calls.run, 0);
    assert.deepEqual(r.told, []);
  });
}

test("a save with nothing open does not ask, look for a tool, or say anything", async () => {
  const r = rig();
  assert.equal(await r.flow.request(false), null);
  assert.deepEqual(r.calls, { detect: 0, ask: 0, manual: 0, run: 0, find: 0, engines: 0, installing: 0, changed: 0 });
  assert.deepEqual(r.told, []);
  assert.equal(r.flow.phase, "idle");
});

test("a save while the install command runs says nothing and starts nothing", async () => {
  const r = rig({ hold: ["run"] });
  const install = r.flow.request(true);
  await settleSteps();
  assert.equal(r.flow.phase, "running");

  for (let i = 0; i < 3; i++) { assert.equal(await r.flow.request(false), null); }

  assert.deepEqual(r.told, []);
  assert.equal(r.calls.run, 1);
  r.open.run.settle(true);
  assert.equal(await install, BAWBEL);
});

// ── "Already running" is said only while the install command runs ────────────

test("a command while the question is open says it waits for an answer, not that an install runs", async () => {
  const r = rig({ hold: ["ask"] });
  const startUp = r.flow.request(true);
  await settleSteps();

  assert.equal(await r.flow.request(true), null);

  assert.equal(r.told.length, 1);
  assert.equal(r.told[0].level, "info");
  assert.match(r.told[0].text, /waiting for an answer/);
  assert.doesNotMatch(r.told[0].text, /already running/);
  assert.equal(r.calls.ask, 1, "a second question was opened");
  r.open.ask.settle(false);
  await startUp;
});

test("a command while the message about no pipx or uv is open says it waits for an answer", async () => {
  const r = rig({ tools: { pipx: false, uv: false }, hold: ["manual"] });
  const startUp = r.flow.request(true);
  await settleSteps();

  assert.equal(await r.flow.request(true), null);

  assert.equal(r.told.length, 1);
  assert.match(r.told[0].text, /waiting for an answer/);
  assert.doesNotMatch(r.told[0].text, /already running/);
  assert.equal(r.calls.manual, 1);
  r.open.manual.settle();
  await startUp;
});

test("a command while the install command runs says an install is already running", async () => {
  const r = rig({ hold: ["run"] });
  const install = r.flow.request(true);
  await settleSteps();

  assert.equal(await r.flow.request(true), null);

  assert.equal(r.told.length, 1);
  assert.match(r.told[0].text, /already running/);
  assert.equal(r.calls.run, 1, "the install command was started twice");
  r.open.run.settle(true);
  await install;
});

test("a command while pipx and uv are being looked for says so, not that an install runs", async () => {
  const r = rig({ hold: ["detect"] });
  const startUp = r.flow.request(true);
  await settleSteps();
  assert.equal(r.flow.phase, "checking");

  assert.equal(await r.flow.request(true), null);

  assert.equal(r.told.length, 1);
  assert.match(r.told[0].text, /looking for pipx or uv/);
  assert.doesNotMatch(r.told[0].text, /already running/);
  r.open.detect.settle(null);
  await startUp;
});

test("the phase follows the flow: idle, asking, running, idle", async () => {
  const r = rig({ hold: ["ask", "run"] });
  assert.equal(r.flow.phase, "idle");
  const install = r.flow.request(true);
  await settleSteps();
  assert.equal(r.flow.phase, "asking");
  r.open.ask.settle(true);
  await settleSteps();
  assert.equal(r.flow.phase, "running");
  r.open.run.settle(true);
  await install;
  assert.equal(r.flow.phase, "idle");
});

// ── A command the person starts may still ask ────────────────────────────────

test("after Not now, a command the person starts asks again", async () => {
  const r = rig({ yes: false });
  await r.flow.request(true);
  await r.flow.request(true);
  assert.equal(r.calls.ask, 2);
  assert.equal(r.calls.run, 0);
});

test("a command the person starts shows the exact command in the question", async () => {
  const r = rig({ yes: false });
  await r.flow.request(true);
  assert.match(r.questions[0], /pipx install --force "bawbel-scanner\[yara\]"/);
});

// ── What happens at the end of an install ────────────────────────────────────

test("an install that leaves YARA active is reported as installed, and the status bar is refreshed", async () => {
  const r = rig();
  assert.equal(await r.flow.request(true), BAWBEL);
  assert.equal(r.calls.installing, 1);
  assert.equal(r.told.length, 1);
  assert.equal(r.told[0].level, "info");
  assert.match(r.told[0].text, /YARA is active/);
  assert.ok(r.calls.changed >= 1);
});

test("an install that leaves YARA off is a warning, not a success", async () => {
  const r = rig({ engines: "version-no-yara" });
  assert.equal(await r.flow.request(true), BAWBEL);
  assert.equal(r.told[0].level, "warning");
  assert.match(r.told[0].text, /YARA is not active/);
});

test("an install command that fails is an error, and the next command can start again", async () => {
  const r = rig({ runOk: false });
  assert.equal(await r.flow.request(true), null);
  assert.equal(r.told[0].level, "error");
  assert.match(r.told[0].text, /failed/);
  assert.equal(r.flow.phase, "idle");
  await r.flow.request(true);
  assert.equal(r.calls.run, 2);
});

test("an install that finishes with no bawbel to find says so, and finds no CLI", async () => {
  const r = rig({ found: null });
  assert.equal(await r.flow.request(true), null);
  assert.equal(r.told[0].level, "warning");
  assert.match(r.told[0].text, /cannot find bawbel/);
  assert.equal(r.calls.engines, 0);
});

test("a port that throws does not leave the flow stuck", async () => {
  const ports: InstallPorts = {
    detect: () => Promise.reject(new Error("spawn failed")),
    ask: () => Promise.resolve(false), showManual: () => Promise.resolve(), run: () => Promise.resolve(true),
    find: () => Promise.resolve(null), engines: () => Promise.resolve(checkEngines("")),
    tell: () => {}, installing: () => {}, changed: () => {},
  };
  const flow = new InstallFlow(ports);
  await assert.rejects(flow.request(true), /spawn failed/);
  assert.equal(flow.phase, "idle");
});
