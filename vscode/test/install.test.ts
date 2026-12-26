// How the extension installs the CLI, and what it says about the result.
// Pure module: no VS Code host needed. Run with `npm test`.
//
// The inputs for the YARA check are real `bawbel version` output (see fixtures.ts). The install
// commands were run for real with pipx 1.4.3 and uv 0.14.0 in a temporary HOME; the results are in
// the pull request that added this file.

import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  INSTALL_DOCS_URL,
  INSTALL_SPEC,
  afterInstall,
  checkEngines,
  installPlan,
  installQuestion,
  isOlderThan,
  manualInstallMessage,
  olderCliMessage,
  parseVersion,
  shouldWarnOlder,
} from "../src/core/install";
import { fixture } from "./fixtures";

const PIPX_ARGS = ["install", "--force", "bawbel-scanner[yara]"];
const UV_ARGS   = ["tool", "install", "--force", "bawbel-scanner[yara]"];
const PIPX_LINE = 'pipx install --force "bawbel-scanner[yara]"';
const UV_LINE   = 'uv tool install --force "bawbel-scanner[yara]"';

const COMBOS = [
  { pipx: true,  uv: true },
  { pipx: true,  uv: false },
  { pipx: false, uv: true },
  { pipx: false, uv: false },
];

// ── Which tool, which command ────────────────────────────────────────────────

test("pipx is used when both pipx and uv are present", () => {
  const plan = installPlan({ pipx: true, uv: true });
  assert.equal(plan?.tool, "pipx");
  assert.equal(plan?.command, "pipx");
  assert.deepEqual(plan?.args, PIPX_ARGS);
});

test("uv is used when pipx is not present", () => {
  const plan = installPlan({ pipx: false, uv: true });
  assert.equal(plan?.tool, "uv");
  assert.equal(plan?.command, "uv");
  assert.deepEqual(plan?.args, UV_ARGS);
});

test("with neither tool there is no plan, so nothing is run", () => {
  assert.equal(installPlan({ pipx: false, uv: false }), null);
});

test("the command as shown is the command that is run, with the extra quoted", () => {
  const pipx = installPlan({ pipx: true, uv: false });
  const uv   = installPlan({ pipx: false, uv: true });
  assert.equal(pipx?.display, PIPX_LINE);
  assert.equal(uv?.display, UV_LINE);
  assert.equal(INSTALL_SPEC, "bawbel-scanner[yara]");
});

test("the arguments are fixed text: the same for every call, and a copy each time", () => {
  assert.equal(installPlan.length, 1, "the only input is which tools are present");
  for (const present of COMBOS) {
    const plan = installPlan(present);
    if (!plan) { continue; }
    assert.deepEqual(plan.args, plan.tool === "pipx" ? PIPX_ARGS : UV_ARGS);
    plan.args.push("--evil");
  }
  assert.deepEqual(installPlan({ pipx: true, uv: false })?.args, PIPX_ARGS);
});

test("no plan runs pip or python", () => {
  for (const present of COMBOS) {
    const plan = installPlan(present);
    if (!plan) { continue; }
    assert.ok(plan.command === "pipx" || plan.command === "uv", plan.command);
    assert.ok(!plan.args.some(a => /^pip|python/.test(a)), plan.args.join(" "));
  }
});

test("pip is not run anywhere in the install code", () => {
  const root = path.join(__dirname, "..", "..", "src", "core");
  for (const file of ["cli.ts", "install.ts"]) {
    const source = fs.readFileSync(path.join(root, file), "utf8");
    assert.doesNotMatch(source, /["'`]pip3?["'`]/, `${file} names pip as a program`);
    assert.doesNotMatch(source, /-m pip|["'`]python3?["'`]/, `${file} runs python -m pip`);
  }
});

// ── What is said before and instead of an install ───────────────────────────

test("the question shows the exact command", () => {
  for (const [present, line] of [[{ pipx: true, uv: false }, PIPX_LINE], [{ pipx: false, uv: true }, UV_LINE]] as const) {
    const plan = installPlan(present);
    assert.ok(plan);
    assert.ok(installQuestion(plan).includes(line), installQuestion(plan));
  }
});

test("with neither tool the message says nothing was run, and gives the command and the link", () => {
  const text = manualInstallMessage();
  assert.match(text, /neither pipx nor uv/);
  assert.match(text, /nothing was run/i);
  assert.ok(text.includes(PIPX_LINE), text);
  assert.ok(text.includes("https://bawbel.io/docs/#install"), text);
  assert.equal(INSTALL_DOCS_URL, "https://bawbel.io/docs/#install");
});

// ── The YARA check after the install: real `bawbel version` output ─────────

test("YARA active is read from 1.5.0 output with the YARA extra", () => {
  const check = checkEngines(fixture("scanner-1.5.0", "version-yara"));
  assert.equal(check.yara, "active");
  assert.equal(check.version, "1.5.0");
  assert.match(check.yaraLine ?? "", /YARA/);
});

test("YARA not installed is read from 1.5.0, 1.4.0 and 1.3.0 output", () => {
  for (const [scanner, version] of [["scanner-1.5.0", "1.5.0"], ["scanner-1.4.0", "1.4.0"], ["scanner-1.3.0", "1.3.0"]] as const) {
    const check = checkEngines(fixture(scanner, "version-no-yara"));
    assert.equal(check.yara, "inactive", scanner);
    assert.equal(check.version, version, scanner);
  }
});

test("output that has no YARA line, or no output, is unknown, never active", () => {
  assert.equal(checkEngines("").yara, "unknown");
  assert.equal(checkEngines("Bawbel Scanner v1.5.0\nVersion:  1.5.0\n").yara, "unknown");
  assert.equal(checkEngines("Traceback (most recent call last):\n  ...\n").yara, "unknown");
});

test("only a line that starts with a check mark and says active is active", () => {
  const word = "Detection Engines:\n  ✗  YARA        disabled  ·  set YARA_ON=1 to make it active\n";
  assert.equal(checkEngines(word).yara, "inactive");
  const colour = "Detection Engines:\n  \x1b[32m✓\x1b[0m  YARA        v4.5.4  ·  active\n";
  assert.equal(checkEngines(colour).yara, "active");
  const unclear = "Detection Engines:\n  ?  YARA        starting\n";
  assert.equal(checkEngines(unclear).yara, "unknown");
});

// ── What is said after the install ──────────────────────────────────────────

test("YARA active on 1.5.0 is the only result that is reported as installed and active", () => {
  const ok = afterInstall(checkEngines(fixture("scanner-1.5.0", "version-yara")), "/tool/bin/bawbel");
  assert.equal(ok.level, "info");
  assert.match(ok.text, /YARA is active/);
  assert.match(ok.text, /1\.5\.0/);
  assert.ok(ok.text.includes("/tool/bin/bawbel"), ok.text);
});

test("YARA not active is a warning that says so, and does not say it worked", () => {
  const notice = afterInstall(checkEngines(fixture("scanner-1.5.0", "version-no-yara")), "/tool/bin/bawbel");
  assert.equal(notice.level, "warning");
  assert.match(notice.text, /YARA is not active/);
  assert.doesNotMatch(notice.text, /YARA is active|✓|success/i);
  assert.ok(notice.text.includes("/tool/bin/bawbel"), notice.text);
});

test("a YARA state that cannot be read is a warning that says the check could not be made", () => {
  const notice = afterInstall(checkEngines(""), "/tool/bin/bawbel");
  assert.equal(notice.level, "warning");
  assert.match(notice.text, /could not tell/);
  assert.doesNotMatch(notice.text, /YARA is active|✓|success/i);
});

test("an older CLI found after the install is a warning, even with YARA active", () => {
  const check = { version: "1.3.0", yara: "active" as const, yaraLine: "✓  YARA  v4.5.4  ·  active" };
  const notice = afterInstall(check, "/old/bin/bawbel");
  assert.equal(notice.level, "warning");
  assert.match(notice.text, /older than 1\.5\.0/);
  assert.ok(notice.text.includes("/old/bin/bawbel"), notice.text);
});

// ── The CLI is older than 1.5.0 ─────────────────────────────────────────────

test("a version is read from `bawbel --version` and `bawbel version` output", () => {
  assert.equal(parseVersion("Bawbel Scanner v1.5.0\n"), "1.5.0");
  assert.equal(parseVersion("Version:  1.4.0"), "1.4.0");
  assert.equal(parseVersion("1.10.2"), "1.10.2");
  assert.equal(parseVersion("1.6.0rc1"), "1.6.0rc1");
  assert.equal(parseVersion(""), null);
  assert.equal(parseVersion("not a version"), null);
});

test("versions are compared as numbers, and a release candidate is older than its release", () => {
  assert.equal(isOlderThan("1.4.0", "1.5.0"), true);
  assert.equal(isOlderThan("1.3.0", "1.5.0"), true);
  assert.equal(isOlderThan("1.5.0", "1.5.0"), false);
  assert.equal(isOlderThan("1.10.0", "1.5.0"), false);
  assert.equal(isOlderThan("2.0.0", "1.5.0"), false);
  assert.equal(isOlderThan("1.5.0rc1", "1.5.0"), true);
  assert.equal(isOlderThan("1.5.1", "1.5.0"), false);
});

test("the warning is given once per session, and only for a CLI that is older", () => {
  assert.equal(shouldWarnOlder("Bawbel Scanner v1.3.0", false), true);
  assert.equal(shouldWarnOlder("Bawbel Scanner v1.3.0", true), false);
  assert.equal(shouldWarnOlder("Bawbel Scanner v1.5.0", false), false);
  assert.equal(shouldWarnOlder("Bawbel Scanner v1.6.0", false), false);
  assert.equal(shouldWarnOlder(null, false), false);
  assert.equal(shouldWarnOlder("garbage", false), false);
});

test("the old-CLI message names the version and 1.5.0", () => {
  const text = olderCliMessage("1.3.0");
  assert.match(text, /1\.3\.0/);
  assert.match(text, /older than 1\.5\.0/);
});
