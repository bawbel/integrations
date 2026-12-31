"""Tests that every tests/test_*.py file is run by a workflow.

Standard library only: python3 -m unittest tests.test_workflows_run_the_tests -v

A test file that no workflow runs protects nothing, and nothing says so. tests/test_docs_snippets.py
ran in no workflow after the Pins job was narrowed to one file. This test reads the workflows and
fails for a test file whose module name appears in none of them. A mention in a comment, or in the
`name:` of a job or a step, is not a run: only the other lines count.
"""

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def running_text(workflow: str) -> str:
    """The workflow without its comment lines and without the `name:` of a job or a step."""
    kept = []
    for line in workflow.splitlines():
        stripped = line.strip()
        if stripped.startswith("#") or re.match(r"^(-\s+)?name:", stripped):
            continue
        kept.append(line)
    return "\n".join(kept)


def not_run(modules: list[str], workflows: list[str]) -> list[str]:
    """The modules (`test_x`) that no workflow names as a whole word, outside comments and names."""
    text = "\n".join(running_text(workflow) for workflow in workflows)
    return [module for module in modules if not re.search(rf"(?<![\w]){re.escape(module)}(?![\w])", text)]


class EveryTestFileRuns(unittest.TestCase):
    """The real tests/ folder against the real workflows."""

    def test_each_test_file_is_run_by_a_workflow(self):
        modules = sorted(path.stem for path in (ROOT / "tests").glob("test_*.py"))
        self.assertTrue(modules, "no tests/test_*.py file found")
        workflows = [
            path.read_text(encoding="utf-8")
            for pattern in ("*.yml", "*.yaml")
            for path in sorted((ROOT / ".github" / "workflows").glob(pattern))
        ]
        self.assertTrue(workflows, "no workflow found")
        self.assertEqual(
            not_run(modules, workflows),
            [],
            "these test files are run by no workflow: add them to one, for example the Pins job",
        )


class RunCheck(unittest.TestCase):
    """The check itself: what counts as a run, and what does not."""

    def test_a_module_in_a_run_line_counts(self):
        workflow = "steps:\n  - run: python3 -m unittest tests.test_a -v\n"
        self.assertEqual(not_run(["test_a"], [workflow]), [])

    def test_a_discover_pattern_counts(self):
        workflow = '    run: python3 -m unittest discover -s tests -p "test_b.py" -v\n'
        self.assertEqual(not_run(["test_b"], [workflow]), [])

    def test_a_comment_does_not_count(self):
        workflow = "# tests/test_c.py is run elsewhere\nsteps: []\n"
        self.assertEqual(not_run(["test_c"], [workflow]), ["test_c"])

    def test_a_step_name_does_not_count(self):
        workflow = "steps:\n  - name: Tests (tests/test_d.py)\n    run: echo hello\n"
        self.assertEqual(not_run(["test_d"], [workflow]), ["test_d"])

    def test_a_longer_name_does_not_count(self):
        workflow = "    run: python3 -m unittest tests.test_e_more\n"
        self.assertEqual(not_run(["test_e"], [workflow]), ["test_e"])

    def test_each_module_is_checked_on_its_own(self):
        workflow = "    run: python3 -m unittest tests.test_f\n"
        self.assertEqual(not_run(["test_f", "test_g"], [workflow]), ["test_g"])


if __name__ == "__main__":
    unittest.main()
