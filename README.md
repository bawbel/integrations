# bawbel-integrations

Integrations for [Bawbel Scanner](https://bawbel.io): scan agentic AI
components for [AVE vulnerabilities](https://github.com/aveproject/ave)
across every stage of your development workflow.

[![GitHub Actions](https://img.shields.io/badge/GitHub%20Actions-v1-1db894)](action.yml)
[![VS Code](https://img.shields.io/badge/VS%20Code-Marketplace-1db894)](https://marketplace.visualstudio.com/items?itemName=bawbel.bawbel-scanner)
[![AVE Records](https://img.shields.io/badge/AVE-records-1db894)](https://github.com/aveproject/ave)

---

## Integrations

| Integration | Status | Directory |
|---|---|---|
| [GitHub Actions](#github-actions) | ✅ v1 | [`action.yml`](action.yml) |
| [VS Code Extension](#vs-code-extension) | ✅ | [`vscode/`](vscode/) |
| [Pre-commit](#pre-commit) | ✅ v1.1 | [`.pre-commit-hooks.yaml`](.pre-commit-hooks.yaml) |
| [GitLab CI](#gitlab-ci) | ✅ v1.1 | [`examples/gitlab-ci.yml`](examples/gitlab-ci.yml) |
| [Jenkins](#jenkins) | ✅ v1.1 | [`examples/Jenkinsfile`](examples/Jenkinsfile) |
| [CircleCI](#circleci) | ✅ v1.1 | [`examples/circleci.yml`](examples/circleci.yml) |
| [Azure DevOps](#azure-devops) | ✅ v1.1 | [`examples/azure-devops.yml`](examples/azure-devops.yml) |
| [Bitbucket Pipelines](#bitbucket-pipelines) | ✅ v1.1 | [`examples/bitbucket-pipelines.yml`](examples/bitbucket-pipelines.yml) |
| [Gate manifest lint](#gate-manifest-lint) | New | [`gate-lint/action.yml`](gate-lint/action.yml), [`examples/gitlab-ci-gate-lint.yml`](examples/gitlab-ci-gate-lint.yml) |

---

## GitHub Actions

Scan on every push and pull request. Findings appear as inline PR annotations
in the GitHub Security tab via SARIF upload. Blocks merges on CRITICAL or HIGH
findings.

The action reference is `bawbel/integrations`. Use that name, not
`bawbel/scanner` or `bawbel/bawbel-integrations`. Pin it to a commit SHA and write the
release in a trailing comment, as below: a tag can be moved, a commit cannot.
See [Pinning and releases](#pinning-and-releases).

```yaml
# .github/workflows/bawbel.yml
name: Bawbel Security Scan
on: [push, pull_request]

jobs:
  scan:
    runs-on: ubuntu-latest
    permissions:
      security-events: write
      contents: read
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - uses: bawbel/integrations@e93f9e8525e87777ab6cfff694dca9f01fb3013a # v1.2.1
        with:
          path: .
          fail-on-severity: high
      - uses: github/codeql-action/upload-sarif@ce5e7eeac396d720fe2d802714996c8ce561e311 # v3.39.0
        if: always()
        with:
          sarif_file: bawbel-results.sarif
```

**Inputs**

| Input | Default | Description |
|---|---|---|
| `path` | `.` | Path to scan |
| `fail-on-severity` | `high` | `critical` \| `high` \| `medium` \| `low` \| `none` |
| `fail-on-recommendation` | `none` | `none` \| `review` \| `block`. Fails the step on the scanner's recommendation, also when there are no findings. Needs `bawbel-scanner` 1.5.0 or later |
| `format` | `sarif` | `sarif` \| `json` \| `text` |
| `no-ignore` | `false` | Override all `bawbel-ignore` suppressions (audit mode) |
| `recursive` | `true` | Scan subdirectories |
| `version` | `latest` | `bawbel-scanner` version to install |
| `extras` | `yara` | pip extras: `yara semgrep llm magika all`. `all` also installs Semgrep, Magika and the LLM stage. |

**Outputs**

| Output | Value |
|---|---|
| `result` | `findings` when there are findings. `review` when there are none and `recommendation` is `REVIEW` or `BLOCK`. `clean` when `recommendation` is `ALLOW`, and when it is empty |
| `recommendation` | The strictest of `ALLOW`, `REVIEW` and `BLOCK` over all files scanned, as the scanner gives it. Empty when the installed scanner gives none (before 1.4.0) |
| `findings-count` | Number of active findings |
| `risk-score` | The highest risk score, 0.0 to 10.0 |
| `sarif-file` | Path of the SARIF file, when `format` is `sarif` |

**`result` can be `review`.** A scan can have no findings and still be one that the scanner
recommends to review: with `bawbel-scanner` 1.5.0 or later, a folder that holds a script the
scanner did not read is one. `result` said `clean` for it before. A workflow that tests
`result == 'clean'` no longer matches such a scan.

`recommendation` comes from the scan that the action already runs. That scan is given the same
`fail-on-severity` as the severity check, so `BLOCK` means what it means in the scanner's own log:
a finding at that severity or above, or a critical toxic flow, which is findings that together
form an attack chain. `REVIEW` is what the scanner says for other findings, and for a scan it could
not fully read, such as a script it did not read. `ALLOW` says what the scanner's engines found in
the files they read, and no more.

With `fail-on-severity: none` the scan has no severity threshold. A single finding then gives
`REVIEW`, whatever its severity, and only a critical toxic flow gives `BLOCK`. So
`fail-on-recommendation: block` with `fail-on-severity: none` does not fail for one CRITICAL
finding, as in the scanner's own command. The action prints a warning when you set that pair.

See [`action.yml`](action.yml) for full input/output reference.

**What fails the step**

- A finding at or above `fail-on-severity`.
- A recommendation at or above `fail-on-recommendation`: `review` fails on `REVIEW` and `BLOCK`,
  `block` fails on `BLOCK`. It reads the recommendation of the scan that already ran, starts no
  other scan, and works when there are no findings. With `review` or `block`, a scanner older than
  1.5.0 stops the action before any scan, because before 1.5.0 the scanner does not recommend
  REVIEW for a script it left unread. A value other than `none`, `review` or `block` also stops
  the action before any scan.
- The scan did not run: the path does not exist, it holds no file the scanner reads, the scanner
  failed to install or start, or `fail-on-severity` is a value the scanner does not accept (it
  takes the lower case names in the table).
- A file could not be scanned, for example one over the scanner's 10 MB limit, or a symlink to a
  file outside `path`. The log names each file and the reason. A symlink to a file that the same
  scan read, such as `CLAUDE.md` to `AGENTS.md`, does not fail the step.

`fail-on-severity: none` turns off the first of these only. `fail-on-recommendation` is `none` by
default, so unless you set it, the step fails in the same cases as before.

The action does not fail when an optional engine is missing or fails, or on a file type the
scanner does not read, such as a script bundled with a skill. The scan output lists both. The
exception is `fail-on-recommendation` set to `review`: it also fails a folder scan that left such
a script unread, because the scanner recommends REVIEW for it.

### Pinning and releases

Releases are tagged `vMAJOR.MINOR.PATCH` and a release tag is never moved. `v1` is a moving
tag that points at the newest `v1.x.y` release. Use it to try the action, not in a pipeline
you rely on. The policy and the release steps are in [RELEASING.md](RELEASING.md).

To pin, take the commit of the release you want and write the release in a comment:

```bash
gh api repos/bawbel/integrations/commits/v1.2.1 --jq .sha
```

Dependabot with the `github-actions` ecosystem keeps SHA pins current. This repo uses it
for its own workflows (`.github/dependabot.yml`).

---

## VS Code Extension

Shows what the Bawbel scanner finds in AI agent components while you edit them: squiggles on the lines,
hover details with a fix hint, and the result in the status bar. It runs the `bawbel` command line
scanner, so it needs the CLI.

```bash
# Install the CLI (the extension also offers to install it, with pipx or uv, and asks first)
pipx install "bawbel-scanner[yara]"      # or: uv tool install "bawbel-scanner[yara]"

# Install the extension from the Marketplace
ext install bawbel.bawbel-scanner
```

**What you get:**

- Red and yellow squiggles on the lines of the findings
- Hover details: severity, matched text, AVE ID when the rule has an AVE record, AIVSS score, and a fix hint or the scanner's own description
- Scan on save, which runs every engine that is installed in the CLI
- Scan of the active file (`Ctrl+Alt+B`, `Cmd+Alt+B` on a Mac), of a folder or of the workspace
- Watch mode: a scan of each file that the editor reports as changed
- Report: `bawbel report` output in a panel beside the editor (`Ctrl+Alt+R`, `Cmd+Alt+R` on a Mac)
- False-positive suppression: right-click a finding, saved to `.bawbel-suppress.json`; `suppressed_by` is taken from `git config user.name`
- Team suppressions: commit `.bawbel-suppress.json` to share them with your team
- Status bar: the result for the file in the active editor: `Bawbel: no findings`, `Bawbel: N finding(s)`, `Bawbel: REVIEW`, `Bawbel: BLOCK`, `Bawbel: scan error`, `Bawbel: not scanned`, `Bawbel: nothing to scan` and `Bawbel: watching`. Hover for the reason

It shows what the scanner finds in the text of a file. `no findings` does not mean there is no risk, scripts next to a skill may not be read, and the extension blocks nothing. If the CLI has the `llm` extra and a provider key is set, the scanner's LLM stage sends the text of the file to that provider for a scan or report that you start; it is off for a scan on save and for watch mode, and `BAWBEL_LLM_ENABLED=false` stops it everywhere. [`vscode/README.md`](vscode/README.md) says what each state means and lists the limits.

**Build from source:**

```bash
cd vscode/
npm install
npx vsce package --no-dependencies
code --install-extension bawbel-scanner-*.vsix
```

**Release builds:** a tag `vscode-vX.Y.Z`, where `X.Y.Z` is the version in `vscode/package.json`,
builds the `.vsix` in GitHub Actions and attaches it to a GitHub Release with a build provenance
attestation. The attestation shows where and how the file was built: this repository's
`vscode-release.yml` workflow, at that tag and commit. It does not show that the extension is
trustworthy. Check a downloaded file with `gh attestation verify <file> --repo bawbel/integrations`.
Publishing to the Marketplace and Open VSX is done by hand.

See [`vscode/README.md`](vscode/README.md) for full documentation.

---

## Pre-commit

Block malicious skills at the commit boundary, before they reach CI.

### Option 1: via the bawbel/integrations repo (recommended)

pre-commit automatically installs `bawbel-scanner` in an isolated virtualenv.
No manual `pip install` needed.

The hooks are in v1.2.0 and later. `rev` is the commit of the release, with the tag in a comment.

```yaml
# .pre-commit-config.yaml
repos:
  - repo: https://github.com/bawbel/integrations
    rev: e93f9e8525e87777ab6cfff694dca9f01fb3013a  # frozen: v1.2.1
    hooks:
      - id: bawbel-scan          # pattern engine only
```

All engines (YARA + Semgrep + Magika; slower, more thorough):

```yaml
repos:
  - repo: https://github.com/bawbel/integrations
    rev: e93f9e8525e87777ab6cfff694dca9f01fb3013a  # frozen: v1.2.1
    hooks:
      - id: bawbel-scan-all
```

Custom severity threshold:

```yaml
repos:
  - repo: https://github.com/bawbel/integrations
    rev: e93f9e8525e87777ab6cfff694dca9f01fb3013a  # frozen: v1.2.1
    hooks:
      - id: bawbel-scan
        args: ["--fail-on-severity", "critical"]
```

Fail on the scanner's recommendation. The scanner gives each file a recommendation: `ALLOW`,
`REVIEW` or `BLOCK`. `BLOCK` is a finding at `--fail-on-severity` or above, or a critical toxic
flow, which is findings that together form an attack chain. Each finding of a chain can be below
the severity threshold, so the threshold alone does not see it. The hook fails on `BLOCK` by
default (`block`). With `review` it also fails on `REVIEW`, which is what the scanner says for
anything else that is not `ALLOW`, such as a finding below the severity threshold:

```yaml
repos:
  - repo: https://github.com/bawbel/integrations
    rev: <release-commit-sha>  # frozen: <release tag>
    hooks:
      - id: bawbel-scan
        args: ["--fail-on-recommendation", "review"]
```

`--fail-on-recommendation` is not in v1.2.1: use a release after it. The environment that
pre-commit builds for the hook installs `bawbel-scanner` 1.5.1 or later.

### Option 2: local hook (air-gapped / no GitHub access)

Use this when your environment cannot reach GitHub, or you want to manage
the scanner version yourself.

```bash
pip install "bawbel-scanner>=1.5.1"
```

```yaml
# .pre-commit-config.yaml
repos:
  - repo: local
    hooks:
      - id: bawbel-scan
        name: Bawbel Scanner
        entry: bawbel scan
        language: system
        types_or: [markdown, yaml, json]
        pass_filenames: true
        args: ["--fail-on-severity", "high"]
```

All engines:

```yaml
repos:
  - repo: local
    hooks:
      - id: bawbel-scan-all
        name: Bawbel Scanner (all engines)
        entry: bawbel scan
        language: system
        types_or: [markdown, yaml, json]
        pass_filenames: true
        args: ["--fail-on-severity", "high"]
```

### Setup

```bash
pip install pre-commit
pre-commit install

# Test without committing
pre-commit run bawbel-scan --all-files
```

### Example output

```
Bawbel Scanner...........................................................Failed
- hook id: bawbel-scan
- exit code: 1

Bawbel Scanner
──────────────────────────────────────────────────
AVE vulnerabilities found (HIGH+):
  [HIGH] AVE-2026-00004  skill.md  line 2

Run 'bawbel report skill.md' for remediation steps.
Add '<!-- bawbel-ignore: rule_id -->' to suppress false positives.
See: https://github.com/bawbel/scanner/blob/main/docs/guides/suppression.md
```

A file whose findings are each below the threshold but together form a critical toxic flow, with
`--fail-on-severity critical`:

```
Bawbel Scanner
──────────────────────────────────────────────────
Scanner recommendation BLOCK:
  flow.md: BLOCK
    toxic flow (CRITICAL): Goal Override + Command Execution Chain
    [HIGH] AVE-2026-00007  flow.md  line 3
    [HIGH] AVE-2026-00004  flow.md  line 5

Run 'bawbel report <file>' for remediation steps.
Add '<!-- bawbel-ignore: rule_id -->' to suppress false positives.
See: https://github.com/bawbel/scanner/blob/main/docs/guides/suppression.md
```

### Suppressing false positives

```markdown
fetch https://internal.company.com  <!-- bawbel-ignore: bawbel-external-fetch -->
```

Skip hooks for one commit:

```bash
git commit --no-verify
```

---

## GitLab CI

This job writes a SARIF report that GitLab shows in the pipeline Security tab. The `sarif`
report type is a GitLab Ultimate feature (see the notes in
[`examples/gitlab-ci.yml`](examples/gitlab-ci.yml)). GitLab ingests a report only from a job
that succeeds, so this job does not use `--fail-on-severity`.

```yaml
# .gitlab-ci.yml
bawbel-scan:
  stage: test
  image: python:3.12-slim
  script:
    - pip install "bawbel-scanner[yara]"
    - bawbel scan . --recursive --format sarif > bawbel-results.sarif
  artifacts:
    reports:
      sarif: bawbel-results.sarif
    paths:
      - bawbel-results.sarif
    when: always
```

Block merge requests on findings with a second job:

```yaml
bawbel-gate:
  stage: test
  image: python:3.12-slim
  script:
    - pip install "bawbel-scanner[yara]"
    - bawbel scan . --recursive --fail-on-severity high
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
```

---

## Jenkins

```groovy
// Jenkinsfile
pipeline {
    agent any

    stages {
        stage('Bawbel Security Scan') {
            steps {
                sh 'pip install "bawbel-scanner[yara]"'
                sh 'bawbel scan . --recursive --format sarif > bawbel-results.sarif'
            }
            post {
                always {
                    // Archive SARIF for downstream processing
                    archiveArtifacts artifacts: 'bawbel-results.sarif',
                                     allowEmptyArchive: true
                }
            }
        }
    }
}
```

Fail the build on HIGH+ findings:

```groovy
stage('Bawbel Security Scan') {
    steps {
        sh '''
            pip install "bawbel-scanner[yara]"
            bawbel scan . --recursive --fail-on-severity high
        '''
    }
}
```

With Docker agent:

```groovy
pipeline {
    agent {
        docker { image 'python:3.12-slim' }
    }
    stages {
        stage('Scan') {
            steps {
                sh 'pip install "bawbel-scanner[yara]"'
                sh 'bawbel scan . --recursive --fail-on-severity high'
            }
        }
    }
}
```

---

## CircleCI

```yaml
# .circleci/config.yml
version: 2.1

jobs:
  bawbel-scan:
    docker:
      - image: cimg/python:3.12
    steps:
      - checkout
      - run:
          name: Install Bawbel Scanner
          command: pip install "bawbel-scanner[yara]"
      - run:
          name: Scan for AVE vulnerabilities
          command: |
            bawbel scan . --recursive --format sarif > bawbel-results.sarif
      - store_artifacts:
          path: bawbel-results.sarif
          destination: security/bawbel-results.sarif

workflows:
  security:
    jobs:
      - bawbel-scan
```

Fail on HIGH+ findings:

```yaml
      - run:
          name: Scan for AVE vulnerabilities
          command: |
            bawbel scan . --recursive --fail-on-severity high
```

---

## Azure DevOps

```yaml
# azure-pipelines.yml
trigger:
  - main
  - develop

pool:
  vmImage: ubuntu-latest

steps:
  - task: UsePythonVersion@0
    inputs:
      versionSpec: '3.12'

  - script: pip install "bawbel-scanner[yara]"
    displayName: Install Bawbel Scanner

  - script: |
      bawbel scan . --recursive --format sarif > bawbel-results.sarif
    displayName: Scan for AVE vulnerabilities

  - task: PublishBuildArtifacts@1
    condition: always()
    inputs:
      pathToPublish: bawbel-results.sarif
      artifactName: bawbel-security-report
```

Fail the pipeline on HIGH+ findings:

```yaml
  - script: |
      bawbel scan . --recursive --fail-on-severity high
    displayName: Scan for AVE vulnerabilities
    failOnStderr: false
```

---

## Bitbucket Pipelines

```yaml
# bitbucket-pipelines.yml
pipelines:
  default:
    - step:
        name: Bawbel Security Scan
        image: python:3.12-slim
        script:
          - pip install "bawbel-scanner[yara]"
          - bawbel scan . --recursive --format sarif > bawbel-results.sarif
        artifacts:
          - bawbel-results.sarif
    - step:
        name: Bawbel Gate
        image: python:3.12-slim
        script:
          - pip install "bawbel-scanner[yara]"
          - bawbel scan . --recursive --fail-on-severity high

  pull-requests:
    '**':
      - step:
          name: Bawbel Security Scan
          image: python:3.12-slim
          script:
            - pip install "bawbel-scanner[yara]"
            - bawbel scan . --recursive --fail-on-severity high
```

---

## Gate manifest lint

Lint [bawbel-gate](https://github.com/bawbel/gate) capability manifests in CI. Two checks,
the ones in gate's DESIGN.md section 11.3:

1. Every `*.yaml` file under `manifests/` is validated against `capability-manifest/v1`.
2. Every manifest under `manifests/prod/` that sets the `external_comms` trifecta flag
   fails if any of its grants has the effect `allow`. Use `approve` or `deny` there.

The second check reads the manifest and nothing else. It does not run the server and cannot
see what a tool does, so a prod manifest that leaves `external_comms` unset is not caught by it.

`gate-lint` is in v1.2.0 and later.

```yaml
# .github/workflows/gate-lint.yml
name: Gate manifest lint
on: [pull_request]

permissions:
  contents: read

jobs:
  lint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - uses: bawbel/integrations/gate-lint@e93f9e8525e87777ab6cfff694dca9f01fb3013a # v1.2.1
        with:
          manifests: manifests
          prod-manifests: manifests/prod
```

**Inputs**

| Input | Default | Description |
|---|---|---|
| `manifests` | `manifests` | Directory of manifests, linted recursively |
| `schema` | `capability-manifest/v1` | Passed to `bawbel-gate lint --schema` |
| `prod-manifests` | `manifests/prod` | Directory checked for the egress rule. Empty string skips the check |
| `forbid-effect` | `allow` | Effect a flagged prod manifest must not grant |
| `tools-with` | `external_comms` | Trifecta flag that selects which prod manifests are checked |
| `version` | `latest` | `bawbel-gate` version to install. Pin one for a reproducible job |

**The action fails closed.** `bawbel-gate lint` exits 0 on a directory that holds no `*.yaml`
file and never reads `*.yml`, so a mistyped path or a manifest saved as `.yml` would read as
a pass. The action fails instead when a directory is missing, holds no `*.yaml` file, or holds
any `*.yml` file.

**Make it a required check.** On GitHub, open the branch protection rule for your default
branch, turn on "Require status checks to pass before merging", and select the job (`lint` in
the example above). On GitLab, turn on "Pipelines must succeed" under Settings > Merge
requests and use [`examples/gitlab-ci-gate-lint.yml`](examples/gitlab-ci-gate-lint.yml), which
runs the same checks and takes the same settings as `GATE_*` variables.

---

## Install Bawbel Scanner

```bash
pip install bawbel-scanner                  # pattern engine only
pip install "bawbel-scanner[yara]"          # pattern + YARA rules (recommended)
pip install "bawbel-scanner[yara,semgrep]"  # pattern + YARA + Semgrep
pip install "bawbel-scanner[magika]"        # + content-type verification
pip install "bawbel-scanner[llm]"           # + LLM semantic analysis
pip install "bawbel-scanner[all]"           # Semgrep, Magika and the LLM stage too (112 packages, about 918 MB with scanner 1.5.1)
```

First scan:

```bash
bawbel scan ./skills/ --recursive
```

---

## Links

- [bawbel.io](https://bawbel.io): web scanner, docs, enterprise
- [bawbel-scanner](https://github.com/bawbel/scanner) - CLI scanner
- [AVE](https://github.com/aveproject/ave): AVE is an open classification of agent attack behavior.
  It was started by the founder of Bawbel, who
  [still maintains it](https://github.com/aveproject/ave/blob/main/GOVERNANCE.md).
  It has its own repository and rules, and any tool can use it.
- [AVE records API](https://api.aveproject.org/records): AVE vulnerability records
- [Docs](https://bawbel.io/docs)

---

## License

Apache License 2.0, see [LICENSE](LICENSE)