#!/usr/bin/env python3
"""
bawbel-pre-commit — pre-commit hook entry point for Bawbel Scanner.

Called by pre-commit with a list of staged file paths as arguments.
Scans each file once and exits non-zero if a finding meets or exceeds the
configured severity threshold, or if the scanner's recommendation for the
file is at or above --fail-on-recommendation.

Exit codes:
    0  — all files clean (or only suppressed findings)
    1  — one or more findings at or above --fail-on-severity
         or a recommendation at or above --fail-on-recommendation
    2  — scan error (file unreadable, engine crash, etc.)
"""

import argparse
import sys
from pathlib import Path

# The scanner version the hook is written for: the spec in .pre-commit-hooks.yaml.
SCANNER_REQUIREMENT = "bawbel-scanner>=1.5.1"

# The recommendations of the scanner, weakest first. A file fails the hook when its
# recommendation is at or after the one named by --fail-on-recommendation.
RECOMMENDATIONS = ("ALLOW", "REVIEW", "BLOCK")
DEFAULT_FAIL_ON_RECOMMENDATION = "block"


def _import_error_message(exc: ImportError) -> str:
    """The scanner is installed but would not import: say what failed, not "not installed"."""
    return (
        "bawbel-scanner is installed but the hook could not import it:\n"
        f"  {type(exc).__name__}: {exc}\n"
        f'The hook is written for "{SCANNER_REQUIREMENT}". A symbol it imports may have moved '
        "or a dependency of the scanner may be missing.\n"
        "Check the installed version with: pip show bawbel-scanner"
    )


def _severity(finding) -> str:
    sev = finding.severity
    return sev.value if hasattr(sev, "value") else str(sev)


def _finding_line(finding, filename: str) -> str:
    line = f"  line {finding.line}" if finding.line else ""
    return f"[{_severity(finding)}] {finding.ave_id or finding.rule_id}  {filename}{line}"


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Bawbel Scanner pre-commit hook"
    )
    parser.add_argument(
        "filenames",
        nargs="*",
        help="Staged files to scan (passed by pre-commit)",
    )
    parser.add_argument(
        "--fail-on-severity",
        default="high",
        choices=["critical", "high", "medium", "low"],
        help=(
            "Minimum severity that causes a non-zero exit (default: high). "
            "It is also the level at which the scanner recommends BLOCK for a finding"
        ),
    )
    parser.add_argument(
        "--fail-on-recommendation",
        default=DEFAULT_FAIL_ON_RECOMMENDATION,
        choices=["review", "block"],
        help=(
            "Lowest recommendation of the scanner that causes a non-zero exit "
            f"(default: {DEFAULT_FAIL_ON_RECOMMENDATION}). "
            "block: a finding at --fail-on-severity or above, or a critical toxic flow, "
            "which is findings that together form an attack chain. "
            "review: also anything else the scanner does not recommend ALLOW for, "
            "such as a finding below the severity threshold"
        ),
    )
    parser.add_argument(
        "--no-ignore",
        action="store_true",
        default=False,
        help="Ignore all bawbel-ignore suppressions — audit mode",
    )
    args = parser.parse_args()

    if not args.filenames:
        return 0

    # Import here so the hook fails fast with a clear message if not installed
    try:
        from scanner.scanner import scan, SEVERITY_SCORES
        # scan() leaves the recommendation empty. The scanner's command line sets it by calling
        # this function, which the scanner does not list in its public API.
        from scanner.core.recommendation import recommend_with_reason
    except ModuleNotFoundError as exc:
        if exc.name == "scanner":
            print(
                "bawbel-scanner not installed.\n"
                f'Run: pip install "{SCANNER_REQUIREMENT}"',
                file=sys.stderr,
            )
        else:
            print(_import_error_message(exc), file=sys.stderr)
        return 2
    except ImportError as exc:
        print(_import_error_message(exc), file=sys.stderr)
        return 2

    threshold = SEVERITY_SCORES.get(args.fail_on_severity.upper(), 0)
    gate = RECOMMENDATIONS.index(args.fail_on_recommendation.upper())
    by_severity: list[tuple[str, object]] = []
    by_recommendation: list[tuple[str, object, str, str | None]] = []
    errors: list[str] = []

    for filename in args.filenames:
        path = Path(filename)
        if not path.exists():
            continue

        result = scan(str(path), no_ignore=args.no_ignore)

        if result.has_error:
            errors.append(f"  {filename}: {result.error}")
            continue

        recommendation, reason = recommend_with_reason(result, args.fail_on_severity)
        if recommendation not in RECOMMENDATIONS:
            # Fail closed: a result with no usable recommendation is never a pass
            errors.append(
                f"  {filename}: the scanner gave no usable recommendation ({recommendation!r})"
            )
            continue

        # Check if any active finding meets the severity threshold
        if any(SEVERITY_SCORES.get(_severity(f), 0) >= threshold for f in result.findings):
            by_severity.append((filename, result))
        elif RECOMMENDATIONS.index(recommendation) >= gate:
            by_recommendation.append((filename, result, recommendation, reason))

    # Print results
    if by_severity or by_recommendation or errors:
        print("Bawbel Scanner")
        print("─" * 50)

    if errors:
        print("Scan errors:")
        for e in errors:
            print(e)

    if by_severity:
        print(f"AVE vulnerabilities found ({args.fail_on_severity.upper()}+):")
        for filename, result in by_severity:
            for f in result.findings:
                print(f"  {_finding_line(f, filename)}")

    if by_recommendation:
        wanted = " or ".join(RECOMMENDATIONS[gate:])
        print(f"Scanner recommendation {wanted}:")
        for filename, result, recommendation, reason in by_recommendation:
            print(f"  {filename}: {recommendation}")
            for flow in result.toxic_flows:
                print(f"    toxic flow ({flow.severity}): {flow.title}")
            if reason:
                print(f"    {reason}")
            for f in result.findings:
                print(f"    {_finding_line(f, filename)}")

    if by_severity or by_recommendation:
        print()
        print(
            f"Run 'bawbel report <file>' for remediation steps.\n"
            f"Add '<!-- bawbel-ignore: rule_id -->' to suppress false positives.\n"
            f"See: https://github.com/bawbel/scanner/blob/main/docs/guides/suppression.md"
        )

    if by_severity or by_recommendation:
        return 1
    if errors:
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
