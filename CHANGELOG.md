# Changelog

Changes to the Action, the pre-commit hook and the CI examples in this repository, newest first.
The VS Code extension has its own list in `vscode/CHANGELOG.md`.

## Unreleased

### Breaking: the Action installs the YARA extra by default

The `extras` input of the Action now defaults to `yara`. It was `all`. A workflow that does not set
`extras` now installs `bawbel-scanner[yara]` and no longer installs `bawbel-scanner[all]`. This is a
breaking change, so it is released as a new major version (see `RELEASING.md`).

What a workflow no longer gets unless it sets `extras`:

- Semgrep rules (the Semgrep engine).
- The Magika file type check.
- The LLM stage.

A build that needs Semgrep, Magika or the LLM stage must now set `extras`:

```yaml
with:
  extras: all
```

`semgrep`, `magika` and `llm` are accepted as well, for a build that needs only one of them.

Why: with scanner 1.5.1, in a fresh virtualenv (Python 3.12, Linux), `[yara]` adds 12 packages and
about 32 MB of disk, and `[all]` adds 112 packages and about 918 MB. The size is `du` of
site-packages before and after, so it counts disk blocks.

Also in this change:

- The install lines in the README and in `examples/` now ask for `bawbel-scanner[yara]`. The README
  lists `[all]` as an option, with what it adds.
- The `bawbel-scan-all` pre-commit hook still installs `bawbel-scanner[all]`.
