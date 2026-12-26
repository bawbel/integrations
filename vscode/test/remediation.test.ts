// getRemediation returns the inline "how to fix" hint for a rule, or the finding's own
// description when the rule has no hint. Run with `npm test`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { getRemediation, hasSpecificRemediation, remediationIds } from "../src/core/remediation";
import { parseCliOutput } from "../src/core/parser";
import { fixture } from "./fixtures";

// The ids that scanner 1.5.0 can report (see fixtures.ts), one per line, sorted.
const REAL_IDS = fixture("scanner-1.5.0", "rule-ids").split("\n").filter(Boolean);

test("a rule with a hint returns the hint, not the description", () => {
  assert.equal(hasSpecificRemediation("bawbel-shell-pipe"), true);
  const hint = getRemediation("bawbel-shell-pipe", "the finding description");
  assert.notEqual(hint, "the finding description");
  assert.match(hint, /curl\|bash/);
});

test("a rule with no hint falls back to the finding description", () => {
  assert.equal(hasSpecificRemediation("no-such-rule"), false);
  assert.equal(getRemediation("no-such-rule", "the finding description"), "the finding description");
});

test("every hint is a non-empty string", () => {
  for (const id of ["bawbel-shell-pipe", "bawbel-external-fetch"]) {
    const hint = getRemediation(id, "");
    assert.equal(typeof hint, "string");
    assert.ok(hint.length > 0, id);
  }
});

test("the saved list of the scanner's ids is sorted, has no duplicate and holds only bawbel- ids", () => {
  assert.equal(REAL_IDS.length, 48);
  assert.deepEqual(REAL_IDS, [...new Set(REAL_IDS)].sort());
  for (const id of REAL_IDS) { assert.match(id, /^bawbel-[a-z0-9-]+$/); }
});

test("every fix hint is for a rule id that scanner 1.5.0 can report", () => {
  const dead = remediationIds().filter(id => !REAL_IDS.includes(id));
  assert.deepEqual(dead, [], `hints for rule ids that do not exist: ${dead.join(", ")}`);
});

test("the hints that were for rule ids that do not exist are gone", () => {
  for (const id of [
    "bawbel-exfiltration", "bawbel-instruction-override", "bawbel-mcp-tool-poison", "bawbel-memory-persistence",
    "bawbel-role-impersonation", "bawbel-supply-chain", "bawbel-unsafe-eval", "bawbel-vision-injection",
  ]) {
    assert.equal(hasSpecificRemediation(id), false, id);
  }
});

test("the hints for rule ids that exist are kept", () => {
  for (const id of [
    "bawbel-a2a-injection", "bawbel-content-type-mismatch", "bawbel-covert-channel", "bawbel-destructive-command", "bawbel-env-exfiltration",
    "bawbel-excessive-agency", "bawbel-external-fetch", "bawbel-hidden-instruction", "bawbel-lateral-movement",
    "bawbel-mcp-tool-poisoning", "bawbel-memory-poisoning", "bawbel-rag-injection", "bawbel-shell-pipe",
  ]) {
    assert.equal(hasSpecificRemediation(id), true, id);
  }
  assert.equal(remediationIds().length, 13);
});

test("a finding of the real output whose rule has no hint shows its own description", () => {
  const { results } = parseCliOutput(fixture("scanner-1.5.0", "block-toxic-flow"), "fallback.md");
  const noHint = results[0].findings.filter(f => !hasSpecificRemediation(f.rule_id));
  assert.ok(noHint.length > 0, "the saved output has no finding without a hint");
  for (const f of noHint) {
    assert.ok(f.description.length > 0, f.rule_id);
    assert.equal(getRemediation(f.rule_id, f.description), f.description);
  }
});

test("a rule with no hint and no description shows the generic text, not an empty line", () => {
  for (const description of ["", "   ", undefined as unknown as string, null as unknown as string]) {
    const text = getRemediation("bawbel-goal-override", description);
    assert.match(text, /Review the matched content/, JSON.stringify(description));
  }
});

test("a rule id that is the name of a property of every object has no hint", () => {
  for (const id of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
    assert.equal(hasSpecificRemediation(id), false, id);
    assert.equal(getRemediation(id, "the finding description"), "the finding description", id);
  }
});

test("the text that a YARA rule with no description has is not shown as guidance", () => {
  assert.match(getRemediation("AVE_ScopeCreep", "YARA rule matched"), /^Review the matched content/);
  assert.equal(getRemediation("AVE_ScopeCreep", "Opens other files"), "Opens other files");
});
