// How a program is started: no shell, no search in the current folder on Windows, and a time limit.
// The Windows rules are tested here as rules, on any platform. No program is started on Windows.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { resolveProgram, runProgram } from "../src/core/run";

const SRC = path.join(__dirname, "..", "..", "src");
const node = process.execPath;
const short = { timeoutMs: 10_000 };

const windows = (cmd: string, pathVar: string, files: string[]): string | null =>
  resolveProgram(cmd, "win32", pathVar, file => files.includes(file));

test("only core/run.ts starts a process, and never with a shell", () => {
  const sources = (fs.readdirSync(SRC, { recursive: true }) as string[]).filter(f => f.endsWith(".ts"));
  assert.ok(sources.length > 10, `the sources were not read: ${sources}`);
  for (const file of sources) {
    const text = fs.readFileSync(path.join(SRC, file), "utf8");
    if (path.basename(file) !== "run.ts") { assert.doesNotMatch(text, /["'](node:)?child_process["']/, file); }
    assert.doesNotMatch(text, /\bshell:(?!\s*false\b)\s*(true|process|["\'`])/, file);
  }
});

test("outside Windows, and for a path, the program is the command itself", () => {
  assert.equal(resolveProgram("bawbel", "linux", "/usr/bin", () => false), "bawbel");
  assert.equal(windows("C:\\tools\\bawbel.exe", "", []), "C:\\tools\\bawbel.exe");
});

test("on Windows a name is looked up in the folders of the PATH, in order", () => {
  const files = ["C:\\b\\bawbel.exe", "D:\\My Tools\\bawbel.exe"];
  assert.equal(windows("bawbel", 'C:\\a;"D:\\My Tools";C:\\b', files), "D:\\My Tools\\bawbel.exe");
  assert.equal(windows("bawbel.exe", "C:\\b\\", files), "C:\\b\\bawbel.exe");
  assert.equal(windows("uv", "C:\\a;C:\\b", files), null);
});

test("on Windows a relative or empty folder of the PATH is not used, and neither is a .cmd file", () => {
  const everywhere = (cmd: string, pathVar: string) => resolveProgram(cmd, "win32", pathVar, f => f.endsWith(".exe"));
  for (const pathVar of ["", ";;", ".", "bin;.\\tools", "\\tools", "C:tools"]) {
    assert.equal(everywhere("bawbel", pathVar), null, JSON.stringify(pathVar));
  }
  assert.equal(windows("bawbel", "C:\\a", ["C:\\a\\bawbel.cmd", "C:\\a\\bawbel"]), null);
});

test("an argument reaches the program as it is", async () => {
  const odd = ["a & b", "$(id)", "`id`", "%PATH%", '"', "x;y", "a|b", "-"];
  const result = await runProgram(node, ["-e", "console.log(JSON.stringify(process.argv.slice(1)))", "--", ...odd], short);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), odd);
});

test("a program that takes too long is stopped, and what it printed is not used", async () => {
  const start = Date.now();
  const result = await runProgram(node, ["-e", "console.log('[]'); setInterval(() => {}, 1000)"], { timeoutMs: 1000 });
  assert.ok(Date.now() - start < 8000, "it was not stopped in time");
  assert.equal(result.code, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /no result within 1 seconds/);
});

test("a program that cannot start gives code 1 and a reason, and does not throw", async () => {
  for (const cmd of ["bawbel-that-is-not-there", "bad\0name"]) {
    const result = await runProgram(cmd, [], short);
    assert.equal(result.code, 1);
    assert.notEqual(result.stderr, "");
  }
});

test("a variable is set for the program only", async () => {
  const result = await runProgram(node, ["-e", "console.log(process.env.BAWBEL_TEST_ONLY)"], { ...short, env: { BAWBEL_TEST_ONLY: "yes" } });
  assert.equal(result.stdout.trim(), "yes");
  assert.equal(process.env.BAWBEL_TEST_ONLY, undefined);
});
