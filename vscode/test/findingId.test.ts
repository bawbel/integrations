// The id that the extension shows for a finding: its AVE id when it has an AVE record, else its rule id.
// Pure module: no VS Code host needed. Run with `npm test`.
//
// A rule has an ave_id "if a record exists, else None" (scanner 1.5.0, scanner/engines/pattern_engine.py).
// The input is real scanner output (see fixtures.ts).

import { test } from "node:test";
import assert from "node:assert/strict";
import { aveIdOf, findingId, hasLine, placeOf, refOf } from "../src/core/findingId";
import { parseCliOutput } from "../src/core/parser";
import { fixture } from "./fixtures";

test("a finding with an AVE id is shown by that id", () => {
  const finding = { rule_id: "bawbel-shell-pipe", ave_id: "AVE-2026-00004" };
  assert.equal(aveIdOf(finding), "AVE-2026-00004");
  assert.equal(findingId(finding), "AVE-2026-00004");
});

test("a finding with null as its ave_id has no AVE id and is shown by its rule id", () => {
  const finding = { rule_id: "bawbel-action-required-run", ave_id: null };
  assert.equal(aveIdOf(finding), null);
  assert.equal(findingId(finding), "bawbel-action-required-run");
});

test("a missing, empty or blank ave_id counts as none", () => {
  for (const ave_id of [undefined, null, "", "   ", "\t"]) {
    const finding = { rule_id: "bawbel-bang-line-skill-script", ave_id };
    assert.equal(aveIdOf(finding), null, JSON.stringify(ave_id));
    assert.equal(findingId(finding), "bawbel-bang-line-skill-script", JSON.stringify(ave_id));
  }
});

test("the id is never the text null", () => {
  for (const ave_id of [undefined, null, ""]) {
    assert.doesNotMatch(findingId({ rule_id: "bawbel-x", ave_id }), /null|undefined/);
  }
});

test("both findings of the real output of scanner 1.5.0 with no AVE record have no AVE id", () => {
  const { results } = parseCliOutput(fixture("scanner-1.5.0", "ave-id-null"), "fallback.md");
  const findings = results[0].findings;
  assert.equal(findings.length, 2);
  for (const f of findings) {
    assert.equal(f.ave_id, null, "the saved output no longer has a null ave_id");
    assert.equal(aveIdOf(f), null);
    assert.equal(findingId(f), f.rule_id);
  }
});

test("the findings of the real output with AVE records are shown by their AVE ids", () => {
  const { results } = parseCliOutput(fixture("scanner-1.5.0", "block-toxic-flow"), "fallback.md");
  const withId = results[0].findings.filter(f => typeof f.ave_id === "string" && f.ave_id.startsWith("AVE-"));
  assert.ok(withId.length > 0);
  for (const f of withId) { assert.equal(findingId(f), f.ave_id); }
});

// ── A finding with no line ───────────────────────────────────────────────────

test("a finding with a line is at that line", () => {
  const finding = { rule_id: "bawbel-shell-pipe", line: 12 };
  assert.equal(hasLine(finding), true);
  assert.equal(placeOf(finding), "line 12");
  assert.equal(refOf(finding), "bawbel-shell-pipe:12");
});

test("a finding with line null, or no line, is in the whole file, and no text says null", () => {
  for (const line of [null, undefined]) {
    const finding = { rule_id: "AVE_ShadowPermission_Override", line };
    assert.equal(hasLine(finding), false, String(line));
    assert.equal(placeOf(finding), "this file", String(line));
    assert.equal(refOf(finding), "AVE_ShadowPermission_Override", String(line));
    assert.doesNotMatch(`${placeOf(finding)} ${refOf(finding)}`, /null|undefined/);
  }
});

test("a line of 0 is a line, and not a missing one", () => {
  assert.equal(hasLine({ line: 0 }), true);
});

test("the YARA finding of the real output has no line, and the findings of the pattern engine have one", () => {
  const { results } = parseCliOutput(fixture("scanner-1.5.0", "yara-line-null"), "fallback.md");
  const yara = results[0].findings.filter(f => f.engine === "yara");
  const pattern = results[0].findings.filter(f => f.engine === "pattern");
  assert.equal(yara.length, 1);
  assert.equal(yara[0].line, null, "the saved output no longer has a null line");
  assert.equal(hasLine(yara[0]), false);
  assert.equal(placeOf(yara[0]), "this file");
  assert.ok(pattern.length >= 1);
  for (const f of pattern) { assert.equal(hasLine(f), true); assert.match(placeOf(f), /^line \d+$/); }
});
