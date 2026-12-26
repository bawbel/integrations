// parseCliOutput turns `bawbel scan --format json` stdout into results and never throws.
// Pure module: no VS Code host needed. Run with `npm test`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCliOutput } from "../src/core/parser";
import { fixture } from "./fixtures";

const FILE_RESULT = {
  file_path: "skills/a.md",
  component_type: "skill",
  risk_score: 8.8,
  max_severity: "HIGH",
  scan_time_ms: 12,
  has_error: false,
  findings: [
    {
      rule_id: "bawbel-shell-pipe",
      ave_id: "AVE-2026-00004",
      title: "Shell pipe",
      description: "pipes a shell command",
      severity: "HIGH",
      line: 3,
      engine: "pattern",
    },
  ],
};

test("a top-level array of file results is parsed as is", () => {
  const { results, error } = parseCliOutput(JSON.stringify([FILE_RESULT]), "fallback.md");
  assert.equal(error, null);
  assert.equal(results.length, 1);
  assert.equal(results[0].file_path, "skills/a.md");
  assert.equal(results[0].findings[0].ave_id, "AVE-2026-00004");
  assert.equal(results[0].max_severity, "HIGH");
});

test("text before the JSON, such as a version header, is skipped", () => {
  const stdout = `Bawbel Scanner v1.3.0\n${JSON.stringify([FILE_RESULT])}\n`;
  const { results, error } = parseCliOutput(stdout, "fallback.md");
  assert.equal(error, null);
  assert.equal(results.length, 1);
});

test("a single object and a { results: [...] } wrapper are both accepted", () => {
  assert.equal(parseCliOutput(JSON.stringify(FILE_RESULT), "f.md").results.length, 1);
  assert.equal(parseCliOutput(JSON.stringify({ results: [FILE_RESULT] }), "f.md").results.length, 1);
});

test("a bare array of findings (old CLI) is attributed to the fallback path", () => {
  const { results, error } = parseCliOutput(JSON.stringify(FILE_RESULT.findings), "fallback.md");
  assert.equal(error, null);
  assert.equal(results.length, 1);
  assert.equal(results[0].file_path, "fallback.md");
  assert.equal(results[0].findings.length, 1);
});

test("missing fields get defaults and a missing findings array becomes empty", () => {
  const { results } = parseCliOutput(JSON.stringify([{ file_path: "x.md" }]), "fallback.md");
  assert.equal(results[0].risk_score, 0);
  assert.equal(results[0].max_severity, "LOW");
  assert.equal(results[0].has_error, false);
  assert.deepEqual(results[0].findings, []);
  assert.equal(results[0].error, undefined);
});

test("empty output is no results and no error", () => {
  assert.deepEqual(parseCliOutput("   \n", "f.md"), { results: [], error: null });
});

test("output with no JSON, and malformed JSON, give an error and no results, never a throw", () => {
  const noJson = parseCliOutput("scanner crashed", "f.md");
  assert.deepEqual(noJson.results, []);
  assert.match(noJson.error ?? "", /No JSON found/);

  const bad = parseCliOutput('[{"file_path": ', "f.md");
  assert.deepEqual(bad.results, []);
  assert.match(bad.error ?? "", /JSON parse failed/);
});

// ── Fields printed by bawbel-scanner 1.5.0 ───────────────────────────────────
// The inputs are the scanner's real output, saved in test/fixtures (see fixtures.ts).

function parseOne(scanner: "scanner-1.5.0" | "scanner-1.4.0" | "scanner-1.3.0", name: string) {
  const { results, error } = parseCliOutput(fixture(scanner, name), "fallback.md");
  assert.equal(error, null);
  assert.equal(results.length, 1);
  return results[0];
}

test("1.5.0 ALLOW: the recommendation, the engines that ran and the ones that did not are read", () => {
  const r = parseOne("scanner-1.5.0", "allow");
  assert.equal(r.recommendation, "ALLOW");
  assert.equal(r.recommendation_reason, null);
  assert.deepEqual(r.engines_run, ["pattern"]);
  assert.equal(r.engines_degraded?.length, 5);
  assert.deepEqual(r.engines_degraded?.[0], { engine: "yara", reason: "not_installed", detail: null });
  assert.deepEqual(r.toxic_flows, []);
  assert.deepEqual(r.suppressed_findings, []);
  assert.equal(r.has_error, false);
});

test("1.5.0 REVIEW with no findings: the reason the scanner gives is kept", () => {
  const r = parseOne("scanner-1.5.0", "review-unread-script");
  assert.equal(r.recommendation, "REVIEW");
  assert.equal(r.recommendation_reason, "no findings, but an executable file was not read: scripts/setup.sh");
  assert.equal(r.findings.length, 0);
});

test("1.5.0 REVIEW because an engine failed: no reason, and the failed engine is listed", () => {
  const r = parseOne("scanner-1.5.0", "review-engine-failed");
  assert.equal(r.recommendation, "REVIEW");
  assert.equal(r.recommendation_reason, null);
  const semgrep = r.engines_degraded?.find(e => e.engine === "semgrep");
  assert.equal(semgrep?.reason, "engine_error");
});

test("1.5.0 BLOCK from a toxic flow: findings and toxic flows are both read", () => {
  const r = parseOne("scanner-1.5.0", "block-toxic-flow");
  assert.equal(r.recommendation, "BLOCK");
  assert.equal(r.findings.length, 5);
  assert.equal(r.toxic_flows?.length, 2);
  assert.equal(r.toxic_flows?.[0].severity, "CRITICAL");
  assert.equal(r.toxic_flows?.[0].flow_id, "credential-exfiltration");
});

test("1.5.0 file over the size limit: has_error is true and there is no recommendation", () => {
  const r = parseOne("scanner-1.5.0", "error-file-too-large");
  assert.equal(r.has_error, true);
  assert.equal(r.recommendation, null);
  assert.deepEqual(r.findings, []);
});

test("1.5.0 symlink refusal is text with no JSON: an error and no results", () => {
  const { results, error } = parseCliOutput(fixture("scanner-1.5.0", "error-symlink"), "link.md");
  assert.deepEqual(results, []);
  assert.match(error ?? "", /No JSON found/);
});

test("1.4.0 prints a recommendation but no reason; 1.3.0 prints neither", () => {
  const allow = parseOne("scanner-1.4.0", "allow");
  assert.equal(allow.recommendation, "ALLOW");
  assert.equal(allow.recommendation_reason, null);
  assert.equal(parseOne("scanner-1.4.0", "block-toxic-flow").recommendation, "BLOCK");

  const old = parseOne("scanner-1.3.0", "no-findings");
  assert.equal(old.recommendation, null);
  assert.equal(old.recommendation_reason, null);
  assert.deepEqual(old.engines_run, []);
  assert.deepEqual(old.engines_degraded, []);
  assert.equal(parseOne("scanner-1.3.0", "findings").findings.length, 5);
});

test("a value of the wrong type is a missing value, never a throw", () => {
  const hostile = {
    file_path: "x.md",
    recommendation: 5,
    recommendation_reason: { a: 1 },
    toxic_flows: [1, null, "x", { severity: "CRITICAL", title: "t" }],
    suppressed_findings: "none",
    engines_run: ["pattern", 3, null],
    engines_degraded: [{ engine: "yara", reason: "not_installed" }, { reason: "x" }, 7, null],
  };
  const { results, error } = parseCliOutput(JSON.stringify([hostile]), "f.md");
  assert.equal(error, null);
  const r = results[0];
  assert.equal(r.recommendation, null);
  assert.equal(r.recommendation_reason, null);
  assert.deepEqual(r.toxic_flows, [{ severity: "CRITICAL", title: "t" }]);
  assert.deepEqual(r.suppressed_findings, []);
  assert.deepEqual(r.engines_run, ["pattern"]);
  assert.deepEqual(r.engines_degraded, [{ engine: "yara", reason: "not_installed", detail: null }]);
});
