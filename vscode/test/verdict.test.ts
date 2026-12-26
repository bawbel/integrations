// What the status bar says about a scan result. The rule: it never says "no findings" for a file that
// was not scanned, that failed to scan, or that the scanner recommends REVIEW or BLOCK for.
// Pure module: no VS Code host needed. Run with `npm test`.
//
// The inputs are real scanner output (see fixtures.ts), except where a test needs a value that
// no scanner prints, such as an unknown recommendation.

import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { parseCliOutput } from "../src/core/parser";
import { BawbelFileResult, StatusState } from "../src/core/types";
import { ResultStore, ScanOutcome, summaryLine, verdictOf, viewOf } from "../src/core/verdict";
import { fixture } from "./fixtures";

type Scanner = "scanner-1.5.0" | "scanner-1.4.0" | "scanner-1.3.0";

function result(scanner: Scanner, name: string): BawbelFileResult {
  const { results } = parseCliOutput(fixture(scanner, name), "fallback.md");
  assert.equal(results.length, 1);
  return results[0];
}

function withRecommendation(base: BawbelFileResult, recommendation: unknown): BawbelFileResult {
  return { ...base, recommendation: recommendation as string };
}

const joined = (lines: string[]) => lines.join("\n");

const ALL_STATES: StatusState[] = [
  "notscanned", "nothing", "nofindings", "findings", "review", "block", "error",
  "scanning", "installing", "watching",
];

// ── One result ───────────────────────────────────────────────────────────────

test("ALLOW with no findings is no findings, and the tooltip says which engines ran and which did not", () => {
  const v = verdictOf(result("scanner-1.5.0", "allow"), 0);
  assert.equal(v.state, "nofindings");
  const text = joined(v.detail);
  assert.match(text, /pattern/);
  assert.match(text, /yara \(not_installed\)/);
  assert.match(text, /no more/);
});

test("REVIEW with no findings is review, and the tooltip gives the scanner's reason", () => {
  const v = verdictOf(result("scanner-1.5.0", "review-unread-script"), 0);
  assert.equal(v.state, "review");
  assert.match(joined(v.detail), /executable file was not read: scripts\/setup\.sh/);
});

test("REVIEW because an engine failed is review, and the tooltip names the engine", () => {
  const v = verdictOf(result("scanner-1.5.0", "review-engine-failed"), 0);
  assert.equal(v.state, "review");
  assert.match(joined(v.detail), /semgrep \(engine_error\)/);
});

test("BLOCK is block: findings and toxic flows are counted in the tooltip", () => {
  const v = verdictOf(result("scanner-1.5.0", "block-toxic-flow"), 5);
  assert.equal(v.state, "block");
  assert.equal(v.findings, 5);
  const text = joined(v.detail);
  assert.match(text, /BLOCK/);
  assert.match(text, /2 toxic flow\(s\)/);
  assert.match(text, /CRITICAL/);
});

test("BLOCK stays block when every finding is suppressed in the editor", () => {
  const v = verdictOf(result("scanner-1.5.0", "block-toxic-flow"), 0);
  assert.equal(v.state, "block");
  assert.match(joined(v.detail), /5 finding\(s\) are not counted/);
});

test("a file the scanner could not scan is an error, not no findings", () => {
  const v = verdictOf(result("scanner-1.5.0", "error-file-too-large"), 0);
  assert.equal(v.state, "error");
  assert.match(joined(v.detail), /could not scan/);
});

test("1.4.0 prints a recommendation: ALLOW is no findings and BLOCK is block", () => {
  assert.equal(verdictOf(result("scanner-1.4.0", "allow"), 0).state, "nofindings");
  assert.equal(verdictOf(result("scanner-1.4.0", "block-toxic-flow"), 5).state, "block");
});

test("1.3.0 prints no recommendation: findings are findings, none is no findings, and the tooltip says why", () => {
  const none = verdictOf(result("scanner-1.3.0", "no-findings"), 0);
  assert.equal(none.state, "nofindings");
  assert.match(joined(none.detail), /did not print a recommendation/);

  const some = verdictOf(result("scanner-1.3.0", "findings"), 5);
  assert.equal(some.state, "findings");
  assert.equal(some.findings, 5);
});

test("1.3.0 findings that are all suppressed in the editor are no findings, with the count in the tooltip", () => {
  const v = verdictOf(result("scanner-1.3.0", "findings"), 0);
  assert.equal(v.state, "nofindings");
  assert.match(joined(v.detail), /5 finding\(s\) are not counted/);
});

test("ALLOW with findings listed is inconsistent: it is review, never no findings", () => {
  const base = result("scanner-1.5.0", "block-toxic-flow");
  const v = verdictOf(withRecommendation(base, "ALLOW"), 5);
  assert.equal(v.state, "review");
  assert.match(joined(v.detail), /ALLOW/);
});

test("a recommendation this extension does not know is review, and the tooltip names it", () => {
  const base = result("scanner-1.5.0", "allow");
  for (const value of ["DENY", "allow", ""]) {
    const v = verdictOf(withRecommendation(base, value), 0);
    assert.equal(v.state, "review", `recommendation ${JSON.stringify(value)}`);
    assert.match(joined(v.detail), /does not know/);
  }
  assert.match(joined(verdictOf(withRecommendation(base, "DENY"), 0).detail), /DENY/);
});

test("text from the scanner is shown on one printable line and is cut short", () => {
  const base = result("scanner-1.5.0", "review-unread-script");
  const hostile = "line one\nESC\u001b[31mred\u001b[0m \u202Eevil\u0007 " + "x".repeat(10_000);
  const v = verdictOf({ ...base, recommendation_reason: hostile }, 0);
  for (const line of v.detail) {
    assert.doesNotMatch(line, /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/);
    assert.ok(line.length < 400, `a line of ${line.length} characters`);
  }
  assert.match(joined(v.detail), /line one/);
});

// ── A scan request, and a file that has no result ────────────────────────────

function outcome(target: string, parts: Partial<ScanOutcome>): ScanOutcome {
  return { target, exitCode: 0, parseError: null, firstOutputLine: "", firstStderrLine: "", ...parts };
}

const noCount = () => 0;
const live = { watching: false, cliFound: true };

test("a symlink refusal (text, no JSON, exit 1) is an error for that file, with the scanner's first line", () => {
  const stdout = fixture("scanner-1.5.0", "error-symlink");
  const { results, error } = parseCliOutput(stdout, "/work/link.md");
  const store = new ResultStore();
  store.record("/work/link.md", results, outcome("/work/link.md", {
    exitCode: 1, parseError: error, firstOutputLine: stdout.split("\n")[0],
  }));
  const v = store.verdictForFile("/work/link.md", 0);
  assert.equal(v?.state, "error");
  assert.match(joined(v?.detail ?? []), /E005/);
});

test("empty output with exit 2 is an error that names the exit code", () => {
  const store = new ResultStore();
  store.record("/work/a.md", [], outcome("/work/a.md", { exitCode: 2, firstStderrLine: "Error: Invalid value for 'PATH'" }));
  const v = store.verdictForFile("/work/a.md", 0);
  assert.equal(v?.state, "error");
  assert.match(joined(v?.detail ?? []), /exit code 2/);
  assert.match(joined(v?.detail ?? []), /Invalid value/);
});

test("exit 0 with no results is not scanned: the scanner found nothing it can scan", () => {
  const store = new ResultStore();
  store.record("/work/empty-dir", [], outcome("/work/empty-dir", {}));
  const v = store.verdictForFile("/work/empty-dir", 0);
  assert.equal(v?.state, "notscanned");
  assert.match(joined(v?.detail ?? []), /nothing it can scan/);
});

test("a later good scan of the same file replaces the failure", () => {
  const store = new ResultStore();
  store.record("/work/a.md", [], outcome("/work/a.md", { exitCode: 2 }));
  const good = { ...result("scanner-1.5.0", "allow"), file_path: "/work/a.md" };
  store.record("/work/a.md", [good], outcome("/work/a.md", {}));
  assert.equal(store.verdictForFile("/work/a.md", 0)?.state, "nofindings");
});

test("a failed scan of one file leaves the result of another file as it was", () => {
  const store = new ResultStore();
  const a = { ...result("scanner-1.5.0", "block-toxic-flow"), file_path: "/work/a.md" };
  store.record("/work/a.md", [a], outcome("/work/a.md", {}));
  store.record("/work/b.md", [], outcome("/work/b.md", { exitCode: 1 }));
  assert.equal(store.verdictForFile("/work/a.md", 5)?.state, "block");
  assert.equal(store.verdictForFile("/work/b.md", 0)?.state, "error");
});

test("a file that was never scanned has no verdict", () => {
  const store = new ResultStore();
  assert.equal(store.verdictForFile("/work/never.md", 0), null);
});

// ── The status bar state ─────────────────────────────────────────────────────

test("before any scan the state is not scanned", () => {
  const status = new ResultStore().statusFor(undefined, noCount, live);
  assert.equal(status.state, "notscanned");
});

test("with no CLI the state is not scanned, and the tooltip says the CLI was not found", () => {
  const status = new ResultStore().statusFor("/work/a.md", noCount, { watching: false, cliFound: false });
  assert.equal(status.state, "notscanned");
  assert.match(joined(status.detail), /not found/);
});

test("with no CLI the tooltip names the install command by the title it has in package.json", () => {
  // out-test/test/verdict.test.js is two directories below the extension root.
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "package.json"), "utf8"));
  const command = manifest.contributes.commands.find((c: { command: string }) => c.command === "bawbel.installCLI");
  assert.ok(command, "package.json has no bawbel.installCLI command");

  const status = new ResultStore().statusFor("/work/a.md", noCount, { watching: false, cliFound: false });
  assert.ok(
    joined(status.detail).includes(`"${command.title}"`),
    `the tooltip does not name "${command.title}": ${joined(status.detail)}`
  );
});

test("a file with no result is not scanned, even when another file has no findings", () => {
  const store = new ResultStore();
  const a = { ...result("scanner-1.5.0", "allow"), file_path: "/work/a.md" };
  store.record("/work/a.md", [a], outcome("/work/a.md", {}));
  assert.equal(store.statusFor("/work/a.md", noCount, live).state, "nofindings");
  assert.equal(store.statusFor("/work/b.md", noCount, live).state, "notscanned");
});

test("the active file's REVIEW is shown while a watch is running", () => {
  const store = new ResultStore();
  const a = { ...result("scanner-1.5.0", "review-unread-script"), file_path: "/work/a.md" };
  store.recordResults([a]);
  assert.equal(store.statusFor("/work/a.md", noCount, { watching: true, cliFound: true }).state, "review");
  assert.equal(store.statusFor("/work/other.md", noCount, { watching: true, cliFound: true }).state, "watching");
});

test("with no active file the worst result of the session is shown: block, error, review, findings, no findings", () => {
  const order: Array<[string, BawbelFileResult | null]> = [
    ["nofindings", { ...result("scanner-1.5.0", "allow"), file_path: "/w/1.md" }],
    ["findings",   { ...result("scanner-1.3.0", "findings"), file_path: "/w/2.md" }],
    ["review",     { ...result("scanner-1.5.0", "review-unread-script"), file_path: "/w/3.md" }],
    ["error",      { ...result("scanner-1.5.0", "error-file-too-large"), file_path: "/w/4.md" }],
    ["block",      { ...result("scanner-1.5.0", "block-toxic-flow"), file_path: "/w/5.md" }],
  ];
  const store = new ResultStore();
  const counts = (p: string) => (p === "/w/2.md" ? 5 : p === "/w/5.md" ? 5 : 0);
  for (const [expected, r] of order) {
    store.recordResults([r as BawbelFileResult]);
    assert.equal(store.statusFor(undefined, counts, live).state, expected);
  }
});

test("the tooltip of a file's state adds how many files got each state this session", () => {
  const store = new ResultStore();
  store.recordResults([
    { ...result("scanner-1.5.0", "block-toxic-flow"), file_path: "/w/1.md" },
    { ...result("scanner-1.5.0", "review-unread-script"), file_path: "/w/2.md" },
    { ...result("scanner-1.5.0", "allow"), file_path: "/w/3.md" },
  ]);
  const status = store.statusFor("/w/3.md", p => (p === "/w/1.md" ? 5 : 0), live);
  assert.equal(status.state, "nofindings");
  assert.match(joined(status.detail), /1 BLOCK/);
  assert.match(joined(status.detail), /1 REVIEW/);
});

// ── The words ────────────────────────────────────────────────────────────────

test("no state says clean, in the label or the tooltip", () => {
  for (const state of ALL_STATES) {
    for (const count of [0, 1, 7]) {
      const view = viewOf(state, count, ["a detail line"]);
      assert.doesNotMatch(view.text, /clean/i, `${state} text`);
      assert.doesNotMatch(view.tooltip, /clean/i, `${state} tooltip`);
    }
  }
});

test("the labels say what the scanner said", () => {
  assert.match(viewOf("nofindings", 0, []).text, /no findings/);
  assert.match(viewOf("review", 0, []).text, /REVIEW/);
  assert.match(viewOf("block", 5, []).text, /BLOCK/);
  assert.match(viewOf("error", 0, []).text, /error/);
  assert.match(viewOf("notscanned", 0, []).text, /not scanned/);
  assert.match(viewOf("findings", 3, []).text, /3 finding\(s\)/);
});

test("only no findings and not scanned have no background colour; review and findings warn; block and error alarm", () => {
  assert.equal(viewOf("nofindings", 0, []).background, "none");
  assert.equal(viewOf("notscanned", 0, []).background, "none");
  assert.equal(viewOf("review", 0, []).background, "warning");
  assert.equal(viewOf("findings", 2, []).background, "warning");
  assert.equal(viewOf("block", 2, []).background, "error");
  assert.equal(viewOf("error", 0, []).background, "error");
});

test("the log line never says clean, and names REVIEW, BLOCK and failure", () => {
  const lines = {
    allow:  summaryLine(result("scanner-1.5.0", "allow")),
    review: summaryLine(result("scanner-1.5.0", "review-unread-script")),
    block:  summaryLine(result("scanner-1.5.0", "block-toxic-flow")),
    error:  summaryLine(result("scanner-1.5.0", "error-file-too-large")),
    old:    summaryLine(result("scanner-1.3.0", "no-findings")),
  };
  for (const [name, line] of Object.entries(lines)) {
    assert.doesNotMatch(line, /clean/i, name);
  }
  assert.match(lines.allow, /no findings/);
  assert.match(lines.review, /REVIEW/);
  assert.match(lines.block, /BLOCK/);
  assert.match(lines.error, /error/i);
});

// ── The newest outcome wins ──────────────────────────────────────────────────
// A scan that fails after a good one replaces it: the file must not keep showing the old result.

function scannedFile(name: string, file: string): BawbelFileResult {
  return { ...result("scanner-1.5.0", name), file_path: file };
}

/** A store in which /work/a.md was scanned with ALLOW, and then the next scan of it went as `failure`. */
function allowThenFailure(failure: ScanOutcome): ResultStore {
  const store = new ResultStore();
  store.record("/work/a.md", [scannedFile("allow", "/work/a.md")], outcome("/work/a.md", {}));
  assert.equal(store.verdictForFile("/work/a.md", 0)?.state, "nofindings");
  store.record("/work/a.md", [], failure);
  return store;
}

function assertErrorEverywhere(store: ResultStore, pattern: RegExp): void {
  const v = store.verdictForFile("/work/a.md", 0);
  assert.equal(v?.state, "error");
  assert.match(joined(v?.detail ?? []), pattern);
  assert.equal(store.statusFor("/work/a.md", noCount, live).state, "error");
  assert.equal(store.statusFor(undefined, noCount, live).state, "error");
}

test("ALLOW, then a scan that crashed with no output, is scan error", () => {
  const store = allowThenFailure(outcome("/work/a.md", { exitCode: 139 }));
  assertErrorEverywhere(store, /exit code 139/);
});

test("ALLOW, then the scanner's symlink refusal (text, no JSON), is scan error", () => {
  const stdout = fixture("scanner-1.5.0", "error-symlink");
  const { results, error } = parseCliOutput(stdout, "/work/a.md");
  assert.deepEqual(results, []);
  const store = allowThenFailure(outcome("/work/a.md", {
    exitCode: 1, parseError: error, firstOutputLine: stdout.split("\n")[0],
  }));
  assertErrorEverywhere(store, /E005/);
});

test("ALLOW, then the file is deleted and the scanner rejects the path, is scan error", () => {
  const store = allowThenFailure(outcome("/work/a.md", {
    exitCode: 2, firstStderrLine: "Error: Invalid value for 'PATH': Path '/work/a.md' does not exist.",
  }));
  assertErrorEverywhere(store, /does not exist/);
});

test("ALLOW, then a scan that finds nothing it can scan, is not scanned", () => {
  const store = allowThenFailure(outcome("/work/a.md", { exitCode: 0 }));
  assert.equal(store.verdictForFile("/work/a.md", 0)?.state, "notscanned");
  assert.equal(store.statusFor("/work/a.md", noCount, live).state, "notscanned");
});

test("after a failed scan, a good scan shows the new result again", () => {
  const store = allowThenFailure(outcome("/work/a.md", { exitCode: 139 }));
  store.record("/work/a.md", [scannedFile("review-unread-script", "/work/a.md")], outcome("/work/a.md", {}));
  assert.equal(store.verdictForFile("/work/a.md", 0)?.state, "review");
  const status = store.statusFor("/work/a.md", noCount, live);
  assert.equal(status.state, "review");
  assert.doesNotMatch(joined(status.detail), /scan error/);
});

test("a failed scan of a file does not change the result of another file", () => {
  const store = new ResultStore();
  store.record("/work/a.md", [scannedFile("allow", "/work/a.md")], outcome("/work/a.md", {}));
  store.record("/work/b.md", [scannedFile("block-toxic-flow", "/work/b.md")], outcome("/work/b.md", {}));
  store.record("/work/a.md", [], outcome("/work/a.md", { exitCode: 139 }));
  assert.equal(store.verdictForFile("/work/a.md", 0)?.state, "error");
  assert.equal(store.verdictForFile("/work/b.md", 5)?.state, "block");
});

test("a failed folder scan leaves the results of the single files in it as they were", () => {
  const store = new ResultStore();
  store.record("/work/a.md", [scannedFile("allow", "/work/a.md")], outcome("/work/a.md", {}));
  store.record("/work/b.md", [scannedFile("block-toxic-flow", "/work/b.md")], outcome("/work/b.md", {}));
  store.record("/work", [], outcome("/work", { exitCode: 2, firstStderrLine: "Error: something" }));
  assert.equal(store.verdictForFile("/work/a.md", 0)?.state, "nofindings");
  assert.equal(store.verdictForFile("/work/b.md", 5)?.state, "block");
  assert.equal(store.verdictForFile("/work", 0)?.state, "error");
  const status = store.statusFor("/work/a.md", noCount, live);
  assert.equal(status.state, "nofindings");
  assert.match(joined(status.detail), /1 scan error/);
});

test("a good folder scan after a failed one clears the failure of the folder", () => {
  const store = new ResultStore();
  store.record("/work", [], outcome("/work", { exitCode: 2 }));
  assert.equal(store.verdictForFile("/work", 0)?.state, "error");
  store.record("/work", [scannedFile("allow", "/work/a.md"), scannedFile("allow", "/work/b.md")], outcome("/work", {}));
  assert.equal(store.verdictForFile("/work", 0), null);
  assert.doesNotMatch(joined(store.statusFor("/work/a.md", noCount, live).detail), /scan error/);
});

// ── Where a field comes from ─────────────────────────────────────────────────

test("the tooltip for a scanner that printed no recommendation says 1.4.0 is the first that does", () => {
  for (const [name, active] of [["no-findings", 0], ["findings", 5]] as const) {
    const v = verdictOf(result("scanner-1.3.0", name), active);
    const text = joined(v.detail);
    assert.match(text, /did not print a recommendation/, name);
    assert.match(text, /1\.4\.0 or later/, name);
    assert.doesNotMatch(text, /1\.5\.0/, name);
  }
});

test("1.4.0 prints a recommendation, so its tooltip does not say that it printed none", () => {
  const text = joined(verdictOf(result("scanner-1.4.0", "allow"), 0).detail);
  assert.doesNotMatch(text, /did not print a recommendation/);
});

// ── A deleted file or folder ─────────────────────────────────────────────────

test("a deleted file is not scanned any more: forgetting it removes its result", () => {
  const store = new ResultStore();
  const a = { ...result("scanner-1.5.0", "allow"), file_path: "/work/a.md" };
  store.record("/work/a.md", [a], outcome("/work/a.md", {}));
  assert.equal(store.statusFor("/work/a.md", noCount, live).state, "nofindings");

  store.forget("/work/a.md");

  assert.equal(store.statusFor("/work/a.md", noCount, live).state, "notscanned");
  assert.equal(store.verdictForFile("/work/a.md", 0), null);
});

test("forgetting a path also removes a failed scan of it", () => {
  const store = new ResultStore();
  store.record("/work/a.md", [], outcome("/work/a.md", { exitCode: 2 }));
  assert.equal(store.verdictForFile("/work/a.md", 0)?.state, "error");

  store.forget("/work/a.md");

  assert.equal(store.verdictForFile("/work/a.md", 0), null);
});

test("forgetting a folder removes what is below it, and not a folder with a similar name", () => {
  const store = new ResultStore();
  const base = result("scanner-1.5.0", "allow");
  for (const file of ["/work/docs/a.md", "/work/docs/deep/b.md", "/work/docs2/c.md", "/work/docs.md"]) {
    store.recordResults([{ ...base, file_path: file }]);
  }

  store.forget("/work/docs");

  assert.equal(store.verdictForFile("/work/docs/a.md", 0), null);
  assert.equal(store.verdictForFile("/work/docs/deep/b.md", 0), null);
  assert.equal(store.verdictForFile("/work/docs2/c.md", 0)?.state, "nofindings");
  assert.equal(store.verdictForFile("/work/docs.md", 0)?.state, "nofindings");
});

test("a forgotten file is no longer the worst result of the session", () => {
  const store = new ResultStore();
  const block = { ...result("scanner-1.5.0", "block-toxic-flow"), file_path: "/work/bad.md" };
  store.record("/work/bad.md", [block], outcome("/work/bad.md", {}));
  assert.equal(store.statusFor(undefined, noCount, live).state, "block");

  store.forget("/work/bad.md");

  assert.equal(store.statusFor(undefined, noCount, live).state, "notscanned");
});

// ── A changed file that watch mode did not scan ──────────────────────────────

const watchingLive = { watching: true, cliFound: true };

test("a changed file with an old no-findings result shows not scanned, also while watching", () => {
  const store = new ResultStore();
  const a = { ...result("scanner-1.5.0", "allow"), file_path: "/work/a.md" };
  store.record("/work/a.md", [a], outcome("/work/a.md", {}));
  assert.equal(store.statusFor("/work/a.md", noCount, watchingLive).state, "nofindings");

  store.invalidate("/work/a.md");

  assert.equal(store.statusFor("/work/a.md", noCount, watchingLive).state, "notscanned");
  assert.equal(store.statusFor("/work/a.md", noCount, live).state, "notscanned");
  assert.equal(store.verdictForFile("/work/a.md", 0)?.state, "notscanned");
});

test("the tooltip of a changed file says that it changed and was not scanned", () => {
  const store = new ResultStore();
  store.invalidate("/work/a.md");
  const text = joined(store.statusFor("/work/a.md", noCount, watchingLive).detail);
  assert.match(text, /changed/);
  assert.match(text, /not scanned/i);
  assert.doesNotMatch(text, /no findings/i);
});

test("a changed file that never had a result is not scanned, where an untouched one is watching", () => {
  const store = new ResultStore();
  store.invalidate("/work/changed.md");
  assert.equal(store.statusFor("/work/changed.md", noCount, watchingLive).state, "notscanned");
  assert.equal(store.statusFor("/work/untouched.md", noCount, watchingLive).state, "watching");
});

test("a good scan after a changed file was invalidated shows the new result", () => {
  const store = new ResultStore();
  store.invalidate("/work/a.md");
  const a = { ...result("scanner-1.5.0", "block-toxic-flow"), file_path: "/work/a.md" };
  store.record("/work/a.md", [a], outcome("/work/a.md", {}));
  assert.equal(store.statusFor("/work/a.md", noCount, watchingLive).state, "block");
});

test("invalidating a file replaces a failed scan of it and leaves other files alone", () => {
  const store = new ResultStore();
  const b = { ...result("scanner-1.5.0", "allow"), file_path: "/work/b.md" };
  store.record("/work/b.md", [b], outcome("/work/b.md", {}));
  store.record("/work/a.md", [], outcome("/work/a.md", { exitCode: 2 }));
  assert.equal(store.verdictForFile("/work/a.md", 0)?.state, "error");

  store.invalidate("/work/a.md");

  assert.equal(store.verdictForFile("/work/a.md", 0)?.state, "notscanned");
  assert.equal(store.verdictForFile("/work/b.md", 0)?.state, "nofindings");
});

test("a changed file that was not scanned is counted as not scanned in the session line", () => {
  const store = new ResultStore();
  const b = { ...result("scanner-1.5.0", "allow"), file_path: "/work/b.md" };
  store.record("/work/b.md", [b], outcome("/work/b.md", {}));
  store.invalidate("/work/a.md");
  assert.match(joined(store.statusFor("/work/b.md", noCount, watchingLive).detail), /1 not scanned/);
});

// ── An empty folder ──────────────────────────────────────────────────────────

const NO_SCANNABLE = "No scannable files found.";

function emptyFolder(scanner: Scanner, overrides: Partial<ScanOutcome> = {}): ResultStore {
  const stdout = fixture(scanner, "empty-folder");
  const { results, error } = parseCliOutput(stdout, "/work/empty");
  const store = new ResultStore();
  store.record("/work/empty", results, outcome("/work/empty", {
    exitCode: 0, parseError: error, firstOutputLine: stdout.split("\n")[0], ...overrides,
  }));
  return store;
}

for (const scanner of ["scanner-1.5.0", "scanner-1.4.0", "scanner-1.3.0"] as const) {
  test(`an empty folder is nothing to scan, not a scan error (${scanner})`, () => {
    assert.equal(fixture(scanner, "empty-folder").trim(), NO_SCANNABLE);
    const v = emptyFolder(scanner).verdictForFile("/work/empty", 0);
    assert.equal(v?.state, "nothing");
    const text = joined(v?.detail ?? []);
    assert.match(text, /No scannable files found/);
    assert.doesNotMatch(text, /failed/i);
  });
}

test("the status bar says nothing to scan for it, with no colour", () => {
  const view = viewOf("nothing", 0, ["detail"]);
  assert.match(view.text, /nothing to scan/);
  assert.doesNotMatch(view.text, /error|scan error/i);
  assert.equal(view.background, "none");
});

test("with no active file the bar shows nothing to scan for an empty folder, and the session line counts it", () => {
  const status = emptyFolder("scanner-1.5.0").statusFor(undefined, noCount, live);
  assert.equal(status.state, "nothing");
  assert.match(joined(status.detail), /1 nothing to scan/);
});

test("the same text with a non-zero exit is still a scan error", () => {
  const v = emptyFolder("scanner-1.5.0", { exitCode: 1 }).verdictForFile("/work/empty", 0);
  assert.equal(v?.state, "error");
});

test("another text with exit 0 is still a scan error, with what the scanner printed", () => {
  const v = emptyFolder("scanner-1.5.0", { firstOutputLine: "Something else went wrong." }).verdictForFile("/work/empty", 0);
  assert.equal(v?.state, "error");
  assert.match(joined(v?.detail ?? []), /Something else went wrong/);
});

test("an empty folder is less serious than a result: the worst result of the session wins", () => {
  const store = emptyFolder("scanner-1.5.0");
  const clean = { ...result("scanner-1.5.0", "allow"), file_path: "/work/a.md" };
  store.record("/work/a.md", [clean], outcome("/work/a.md", {}));
  assert.equal(store.statusFor(undefined, noCount, live).state, "nofindings");
  const bad = { ...result("scanner-1.5.0", "block-toxic-flow"), file_path: "/work/bad.md" };
  store.record("/work/bad.md", [bad], outcome("/work/bad.md", {}));
  assert.equal(store.statusFor(undefined, noCount, live).state, "block");
});

// ── A file that is not scanned because it has unsaved changes ────────────────

test("invalidate with a reason shows that reason in the tooltip, and not the one for a burst", () => {
  const store = new ResultStore();
  store.invalidate("/work/a.md", ["This file has unsaved changes and was not scanned.", "Save it to scan it."]);
  const status = store.statusFor("/work/a.md", noCount, watchingLive);
  assert.equal(status.state, "notscanned");
  const text = joined(status.detail);
  assert.match(text, /unsaved changes/);
  assert.doesNotMatch(text, /many files changed at once/);
});

test("invalidate with no reason keeps the text for a burst", () => {
  const store = new ResultStore();
  store.invalidate("/work/a.md");
  assert.match(joined(store.statusFor("/work/a.md", noCount, watchingLive).detail), /many files changed at once/);
});
