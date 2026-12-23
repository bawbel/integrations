# Pre-commit Integration

## Setup

```bash
pip install pre-commit
pre-commit install
```

Add to `.pre-commit-config.yaml`:

```yaml
repos:
  - repo: https://github.com/bawbel/integrations
    rev: 922b97f6bccc4c7c184c4fd8aec15a9a856be5a6  # frozen: v1.2.0
    hooks:
      - id: bawbel-scan
```

The hooks are in v1.2.0 and later. `rev` is the commit of the release, with the tag in a comment.

That's it. On every `git commit`, Bawbel will scan your staged
`.md`, `.yaml`, and `.json` files for AVE vulnerabilities.

---

## Options

### Fail on different severity

```yaml
hooks:
  - id: bawbel-scan
    args: ["--fail-on-severity", "critical"]  # only block on CRITICAL
```

Choices: `critical` | `high` (default) | `medium` | `low`

### All engines (slower, more thorough)

```yaml
hooks:
  - id: bawbel-scan-all   # uses bawbel-scanner[all]
```

Includes YARA, Semgrep, and Magika on top of the pattern engine.

### Audit mode (ignore suppressions)

```yaml
hooks:
  - id: bawbel-scan
    args: ["--no-ignore"]
```

---

## Example output

```
Bawbel Scanner
──────────────────────────────────────────────────────
AVE vulnerabilities found (HIGH+):
  [HIGH] AVE-2026-00002  skills/search.md  line 12
  [HIGH] AVE-2026-00004  skills/fetch.md   line 7

Run 'bawbel report <file>' for remediation steps.
Add '<!-- bawbel-ignore: rule_id -->' to suppress false positives.
See: https://github.com/bawbel/scanner/blob/main/docs/guides/suppression.md
```

---

## Suppressing false positives

Inline — on the finding line:

```markdown
fetch https://internal.co  <!-- bawbel-ignore: bawbel-external-fetch -->
```

Or skip the commit entirely:

```bash
git commit --no-verify   # skip all hooks
```