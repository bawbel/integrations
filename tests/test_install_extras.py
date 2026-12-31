"""Tests for the pip extras that the Action installs and that the docs tell people to install.

Standard library only (and bash, for one test): python3 -m unittest tests.test_install_extras -v

The Action installs `bawbel-scanner[<extras>]`. The default of `extras` decides what a workflow
gets when it sets nothing, and the README and the examples show the install line a reader copies.
These tests read action.yml, README.md and examples/ as text, and run the install step of
action.yml with a fake `pip` that records what it was asked to install. They do not install
anything: the real install, for the default and for `extras: all`, runs in action-local.yml.

action.yml is read by indentation (a name at two spaces, its fields at four), which holds for the
file in this repository. A test fails if the reader finds nothing, so a change of layout cannot
make a check pass by finding nothing.
"""

import re
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXTRAS = ("yara", "semgrep", "llm", "magika", "all")
# `pip install "bawbel-scanner[yara,semgrep]"` -> the text between the brackets
SPEC = re.compile(r"bawbel-scanner\[(?P<extras>[^\]]*)\]")
# What an `[all]` install line may say to explain itself: what the extra brings.
REASON = re.compile(r"semgrep|magika|llm", re.IGNORECASE)
LOOK_BACK = 2  # lines above an install line that may hold its reason


def unquote(value: str) -> str:
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
        return value[1:-1]
    return value


def action_input(text: str, name: str) -> dict[str, str]:
    """{field: value} of one input of an action.yml: `name:` at two spaces, fields at four."""
    fields: dict[str, str] = {}
    inside = False
    current = False
    for line in text.splitlines():
        if re.match(r"^\S", line):
            inside = line.rstrip() == "inputs:"
            current = False
            continue
        if not inside:
            continue
        header = re.match(r"^  ([A-Za-z0-9_-]+):\s*$", line)
        if header:
            current = header.group(1) == name
            continue
        field = re.match(r"^    ([A-Za-z0-9_-]+):[ \t]*(.*?)\s*$", line)
        if field and current:
            fields[field.group(1)] = unquote(field.group(2))
    return fields


def install_step(text: str) -> str:
    """The shell script of the step `Install Bawbel Scanner`, with its indentation removed."""
    lines = text.splitlines()
    start = next((n for n, line in enumerate(lines) if line.strip() == "- name: Install Bawbel Scanner"), None)
    if start is None:
        return ""
    run = next((n for n in range(start, len(lines)) if re.match(r"^\s+run:\s*\|\s*$", lines[n])), None)
    if run is None:
        return ""
    indent = len(lines[run]) - len(lines[run].lstrip())
    body = []
    for line in lines[run + 1 :]:
        if line.strip() and len(line) - len(line.lstrip()) <= indent:
            break
        body.append(line)
    margin = min((len(line) - len(line.lstrip()) for line in body if line.strip()), default=0)
    return "\n".join(line[margin:] for line in body).strip() + "\n"


def doc_files() -> list[Path]:
    """README.md and every text file under examples/."""
    found = [ROOT / "README.md"]
    found += sorted(path for path in (ROOT / "examples").rglob("*") if path.is_file())
    return found


def unexplained_all(path: Path, text: str) -> list[str]:
    """Install lines that ask for the `all` extra and say nothing of Semgrep, Magika or the LLM stage.

    The reason may be on the line itself or on one of the LOOK_BACK lines above it.
    """
    lines = text.splitlines()
    found = []
    for number, line in enumerate(lines):
        for match in SPEC.finditer(line):
            if "all" not in [part.strip() for part in match.group("extras").split(",")]:
                continue
            near = lines[max(0, number - LOOK_BACK) : number + 1]
            if not any(REASON.search(candidate) for candidate in near):
                found.append(f"{path.name}:{number + 1}: {line.strip()}")
    return found


class ActionExtras(unittest.TestCase):
    """The real action.yml."""

    @classmethod
    def setUpClass(cls):
        cls.text = (ROOT / "action.yml").read_text(encoding="utf-8")
        cls.extras = action_input(cls.text, "extras")

    def test_the_reader_finds_the_input(self):
        # A reader that finds nothing would let the checks below pass for the wrong reason.
        self.assertIn("default", self.extras)
        self.assertIn("description", self.extras)
        self.assertIn("pip install", install_step(self.text))

    def test_the_default_is_yara(self):
        self.assertEqual(self.extras.get("default"), "yara")

    def test_the_description_names_every_value_and_the_default(self):
        description = self.extras.get("description", "")
        for value in EXTRAS:
            self.assertRegex(description, rf"\b{value}\b", f"the description does not name {value!r}")
        self.assertRegex(description, r"(?i)default[^.]*\byara\b", "the description does not say the default is yara")
        self.assertRegex(description, r"(?i)\ball\b[^.]*(semgrep|magika|llm)", "the description does not say what all adds")

    @unittest.skipUnless(shutil.which("bash"), "bash is not on PATH")
    def test_every_value_reaches_pip_unchanged(self):
        # `extras: all` still works: the value of the input is the extra that pip is asked for.
        script = install_step(self.text)
        self.assertTrue(script, "no install step found")
        with tempfile.TemporaryDirectory() as folder:
            fake = Path(folder) / "pip"
            log = Path(folder) / "pip.log"
            fake.write_text('#!/bin/sh\nprintf "%s\\n" "$*" >> "$FAKE_PIP_LOG"\n', encoding="utf-8")
            fake.chmod(0o755)
            for extras in EXTRAS:
                for version in ("latest", "1.5.1"):
                    log.write_text("", encoding="utf-8")
                    env = {
                        "PATH": f"{folder}:/usr/bin:/bin",
                        "FAKE_PIP_LOG": str(log),
                        "BAWBEL_EXTRAS": extras,
                        "BAWBEL_VERSION": version,
                    }
                    done = subprocess.run(["bash", "-c", script], env=env, capture_output=True, text=True, check=False)
                    spec = f"bawbel-scanner[{extras}]" + ("" if version == "latest" else "==1.5.1")
                    with self.subTest(extras=extras, version=version):
                        self.assertEqual(done.returncode, 0, done.stderr)
                        self.assertEqual(log.read_text(encoding="utf-8").strip(), f"install {spec} --quiet")


class InstallLines(unittest.TestCase):
    """The real README and examples."""

    @classmethod
    def setUpClass(cls):
        cls.files = {path: path.read_text(encoding="utf-8") for path in doc_files()}
        cls.readme = cls.files[ROOT / "README.md"]

    def test_the_reader_finds_install_lines(self):
        # Without install lines in the examples, the checks below would have nothing to check.
        installs = [
            path.name
            for path, text in self.files.items()
            if path.parent.name == "examples" and "pip install" in text
        ]
        self.assertGreaterEqual(len(installs), 4, installs)
        self.assertTrue(SPEC.search(self.readme))

    def test_no_install_line_asks_for_all_without_saying_why(self):
        found = []
        for path, text in self.files.items():
            found += unexplained_all(path, text)
        self.assertEqual(found, [], "an install line asks for the all extra and does not say why")

    def test_the_install_line_called_recommended_is_yara(self):
        recommended = [
            line
            for line in self.readme.splitlines()
            if "pip install" in line and "recommended" in line.lower()
        ]
        self.assertTrue(recommended, "the README has no install line called recommended")
        for line in recommended:
            extras = [part.strip() for part in SPEC.search(line).group("extras").split(",")]
            self.assertEqual(extras, ["yara"], line)

    def test_the_README_lists_all_as_an_option(self):
        listed = [line for line in self.readme.splitlines() if "pip install" in line and re.search(r'\[all\]', line)]
        self.assertTrue(listed, "the README does not list the all extra")

    def test_the_inputs_table_shows_the_default_of_action_yml(self):
        action = action_input((ROOT / "action.yml").read_text(encoding="utf-8"), "extras")
        row = next((line for line in self.readme.splitlines() if line.startswith("| `extras` |")), "")
        self.assertTrue(row, "no `extras` row in the README")
        cells = [cell.strip() for cell in row.strip("|").split("|")]
        self.assertEqual(cells[1].strip("`"), action.get("default"))


class ExtrasReaders(unittest.TestCase):
    """The checks themselves: what they find and what they let through."""

    def test_an_all_line_with_a_reason_on_the_line_passes(self):
        text = 'pip install "bawbel-scanner[all]"  # adds Semgrep and Magika\n'
        self.assertEqual(unexplained_all(Path("a.md"), text), [])

    def test_an_all_line_with_a_reason_above_passes(self):
        text = '# needs the LLM stage\nscript:\n  - pip install "bawbel-scanner[all]"\n'
        self.assertEqual(unexplained_all(Path("a.yml"), text), [])

    def test_an_all_line_without_a_reason_is_found(self):
        text = 'pip install "bawbel-scanner[all]"\n'
        self.assertEqual(len(unexplained_all(Path("a.md"), text)), 1)

    def test_a_reason_too_far_above_does_not_count(self):
        text = '# Semgrep\n\n\n\npip install "bawbel-scanner[all]"\n'
        self.assertEqual(len(unexplained_all(Path("a.md"), text)), 1)

    def test_all_among_other_extras_is_found(self):
        text = 'pip install "bawbel-scanner[yara,all]"\n'
        self.assertEqual(len(unexplained_all(Path("a.md"), text)), 1)

    def test_yara_alone_needs_no_reason(self):
        text = 'pip install "bawbel-scanner[yara]"\n'
        self.assertEqual(unexplained_all(Path("a.md"), text), [])

    def test_the_input_reader_takes_fields_of_the_named_input_only(self):
        text = 'inputs:\n  one:\n    default: "a"\n  two:\n    default: "b"\n    description: "d"\noutputs:\n  one:\n    default: "z"\n'
        self.assertEqual(action_input(text, "two"), {"default": "b", "description": "d"})
        self.assertEqual(action_input(text, "one"), {"default": "a"})

    def test_the_step_reader_stops_at_the_end_of_the_script(self):
        text = (
            "steps:\n"
            "  - name: Install Bawbel Scanner\n"
            "    shell: bash\n"
            "    run: |\n"
            "      one\n"
            "        two\n"
            "\n"
            "      three\n"
            "  - name: Next\n"
            "    run: |\n"
            "      other\n"
        )
        self.assertEqual(install_step(text), "one\n  two\n\nthree\n")


if __name__ == "__main__":
    unittest.main()
