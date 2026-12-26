// What the status bar says about a scan result. The rule: it never says "no findings" for a file that
// was not scanned, that failed to scan, or that the scanner recommends REVIEW or BLOCK for.
// Pure module: no VS Code host needed. Run with `npm test`.
//
// The inputs are real scanner output (see fixtures.ts), except where a test needs a value that
// no scanner prints, such as an unknown recommendation.

import { test } from "node:test";
import assert from "node:assert/strict";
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
  "notscanned", "nofindings", "findings", "review", "block", "error",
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
