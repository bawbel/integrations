// Which file changes watch mode scans, and what the person is told about a burst.
// Pure module: no VS Code host needed. Run with `npm test`.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  IGNORED_FOLDERS,
  WATCH_DELAY_MS,
  WATCH_LIMIT,
  SCAN_FOLDER_BUTTON,
  burstMessage,
  isWatched,
  literalGlob,
} from "../src/core/watchRules";

const EXTS = [".md", ".yaml", ".yml", ".json", ".txt"];
const ROOT = "/work/ws";

test("a file with a listed extension below the watched folder is watched", () => {
  assert.equal(isWatched("/work/ws/SKILL.md", ROOT, EXTS), true);
  assert.equal(isWatched("/work/ws/docs/deep/er/tool.yaml", ROOT, EXTS), true);
});

test("the extension is compared without regard to case, as scan on save does", () => {
  assert.equal(isWatched("/work/ws/README.MD", ROOT, EXTS), true);
});

test("a file whose extension is not listed is not watched", () => {
  assert.equal(isWatched("/work/ws/image.png", ROOT, EXTS), false);
  assert.equal(isWatched("/work/ws/script.py", ROOT, EXTS), false);
  assert.equal(isWatched("/work/ws/Makefile", ROOT, EXTS), false);
  assert.equal(isWatched("/work/ws/a.md", ROOT, [".txt"]), false);
});

test("a file below an ignored folder is not watched, at any depth", () => {
  for (const name of [".git", "node_modules", ".venv", "venv", "__pycache__", ".tox", "build", "dist", "out", "target"]) {
    assert.ok(IGNORED_FOLDERS.includes(name), `${name} is not in the list`);
    assert.equal(isWatched(`/work/ws/${name}/a.md`, ROOT, EXTS), false, `${name} at the top`);
    assert.equal(isWatched(`/work/ws/pkg/${name}/lib/a.md`, ROOT, EXTS), false, `${name} deeper`);
  }
});

test("a folder that only has an ignored name in part of its name is watched", () => {
  assert.equal(isWatched("/work/ws/builder/a.md", ROOT, EXTS), true);
  assert.equal(isWatched("/work/ws/node_modules_notes/a.md", ROOT, EXTS), true);
  assert.equal(isWatched("/work/ws/my.git/a.md", ROOT, EXTS), true);
});

test("a watched folder that is itself inside a folder with an ignored name is still watched", () => {
  assert.equal(isWatched("/home/u/build/project/SKILL.md", "/home/u/build/project", EXTS), true);
  assert.equal(isWatched("/home/u/build/project/dist/a.md", "/home/u/build/project", EXTS), false);
});

test("a file that is not below the watched folder is not watched", () => {
  assert.equal(isWatched("/work/other/a.md", ROOT, EXTS), false);
  assert.equal(isWatched("/work/ws2/a.md", ROOT, EXTS), false);
  assert.equal(isWatched("/work/a.md", ROOT, EXTS), false);
});

test("a file written with dots in its path is the same file", () => {
  assert.equal(isWatched("/work/ws/docs/../a.md", ROOT, EXTS), true);
  assert.equal(isWatched("/work/ws/node_modules/../a.md", ROOT, EXTS), true);
});

test("a hidden file that is not an ignored name is watched", () => {
  assert.equal(isWatched("/work/ws/.hidden.md", ROOT, EXTS), true);
  assert.equal(isWatched("/work/ws/.claude/skills/a.md", ROOT, EXTS), true);
});

test("a file name becomes a glob that matches only that name", () => {
  assert.equal(literalGlob("SKILL.md"), "SKILL.md");
  assert.equal(literalGlob("my[1].md"), "my[[]1[]].md");
  assert.equal(literalGlob("a*b?.md"), "a[*]b[?].md");
  assert.equal(literalGlob("{x}.md"), "[{]x[}].md");
});

test("the delay and the limit are the proposed 500 ms and 20 files", () => {
  // The maintainer decides these. A change here is a change to the issue and the README too.
  assert.equal(WATCH_DELAY_MS, 500);
  assert.equal(WATCH_LIMIT, 20);
});

test("the burst message says how many files, the limit, that they were not scanned, and which folder", () => {
  const text = burstMessage(312, "/work/ws");
  assert.match(text, /312 files/);
  assert.match(text, /limit of 20/);
  assert.match(text, /not scanned/i);
  assert.match(text, /old results/i);
  assert.match(text, /\/work\/ws/);
  assert.doesNotMatch(text, /one scan of/i, "the message still promises a folder scan");
  assert.doesNotMatch(text, /\u2014/);
});

test("the button of the burst message is Scan folder", () => {
  assert.equal(SCAN_FOLDER_BUTTON, "Scan folder");
});
