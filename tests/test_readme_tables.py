"""Tests that the input and output tables in README.md match the action.yml files.

Standard library only: python3 -m unittest discover -s tests -p "test_readme_tables.py" -v

The README has a table of inputs and a table of outputs for the Bawbel Scanner action
(action.yml, under "GitHub Actions") and a table of inputs for the gate-lint action
(gate-lint/action.yml, under "Gate manifest lint"). A table that lacks a row, has a row for an
input the action does not have, or gives another default is found here, not by a reader who
copies it.

action.yml is read by indentation (a name at two spaces, its fields at four), which holds for the
two files in this repository. A test fails if the reader finds no input, so a change of layout
cannot make these checks pass by finding nothing.
"""

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
# (heading of the README section, action file)
PAIRS = (
    ("GitHub Actions", "action.yml"),
    ("Gate manifest lint", "gate-lint/action.yml"),
)

ONE_OF = re.compile(r"One of: (?P<values>[a-z0-9_, -]+?)\s*(?:[.(]|$)")
CELL_SEPARATOR = re.compile(r"(?<!\\)\|")


def action_entries(text: str, section: str) -> dict[str, dict[str, str]]:
    """{name: {field: value}} for the `inputs:` or `outputs:` block of an action.yml."""
    entries: dict[str, dict[str, str]] = {}
    inside = False
    current = None
    for line in text.splitlines():
        if re.match(r"^\S", line):  # a top-level key ends the block, or starts it
            inside = line.rstrip() == f"{section}:"
            current = None
            continue
        if not inside:
            continue
        name = re.match(r"^  ([A-Za-z0-9_-]+):\s*$", line)
        if name:
            current = entries.setdefault(name.group(1), {})
            continue
        field = re.match(r"^    ([A-Za-z0-9_-]+):[ \t]*(.*?)\s*$", line)
        if field and current is not None:
            value = field.group(2)
            if len(value) >= 2 and value[0] == value[-1] == '"':
                value = value[1:-1]
            current[field.group(1)] = value
    return entries


def readme_section(text: str, heading: str) -> str:
    """The text under `## heading`, up to the next `## ` heading."""
    pattern = rf"^## {re.escape(heading)}[ \t]*$(.*?)(?=^## |\Z)"
    match = re.search(pattern, text, re.DOTALL | re.MULTILINE)
    return match.group(1) if match else ""


def readme_table(section: str, first_header: str) -> dict[str, list[str]]:
    """{name: [the cells after the name]} of the table whose header row starts `| first_header |`.

    The name has its backticks removed. A cell may hold an escaped pipe (`\\|`).
    """
    rows: dict[str, list[str]] = {}
    lines = section.splitlines()
    for number, line in enumerate(lines):
        if not line.startswith(f"| {first_header} |"):
            continue
        for row in lines[number + 2 :]:  # the line after the header is the `|---|` rule
            row = row.strip()
            if not (row.startswith("|") and row.endswith("|")):
                break
            cells = [cell.strip() for cell in CELL_SEPARATOR.split(row[1:-1])]
            rows[cells[0].strip("`")] = cells[1:]
        break
    return rows


def name_problems(kind: str, entries: dict, rows: dict) -> list[str]:
    found = []
    for name in entries:
        if name not in rows:
            found.append(f"{kind} {name}: the action has it, the README table has no row")
    for name in rows:
        if name not in entries:
            found.append(f"{kind} {name}: the README table has a row, the action has no such {kind}")
    return found


def default_problems(entries: dict, rows: dict) -> list[str]:
    """The Default column is the second column of the inputs table, so cells[0] after the name."""
    found = []
    for name, row in rows.items():
        wanted = entries.get(name, {}).get("default")
        if wanted is None or not row:
            continue
        shown = row[0].strip("`")
        if shown != wanted:
            found.append(f"input {name}: the README default is {shown!r}, action.yml says {wanted!r}")
    return found


def value_problems(entries: dict, rows: dict) -> list[str]:
    """Every value that a description says the input accepts ("One of: a, b") is in its row."""
    found = []
    for name, entry in entries.items():
        match = ONE_OF.search(entry.get("description", ""))
        if not match or name not in rows:
            continue
        cell = " ".join(rows[name])
        shown = set(re.findall(r"[A-Za-z0-9_-]+", " ".join(re.findall(r"`([^`]*)`", cell))))
        for value in (v.strip() for v in match.group("values").split(",")):
            if value and value not in shown:
                found.append(f"input {name}: action.yml accepts {value!r}, the README row does not list it")
    return found


class ReadmeTables(unittest.TestCase):
    """The real README against the real action files."""

    @classmethod
    def setUpClass(cls):
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        cls.found = {}
        for heading, path in PAIRS:
            action = (ROOT / path).read_text(encoding="utf-8")
            section = readme_section(readme, heading)
            cls.found[path] = {
                "inputs": (action_entries(action, "inputs"), readme_table(section, "Input")),
                "outputs": (action_entries(action, "outputs"), readme_table(section, "Output")),
            }

    def test_the_readers_find_the_tables(self):
        # A reader that finds nothing would let every check below pass for the wrong reason.
        for path, found in self.found.items():
            entries, rows = found["inputs"]
            self.assertTrue(entries, f"no inputs found in {path}")
            self.assertTrue(rows, f"no inputs table found in the README for {path}")
        entries, rows = self.found["action.yml"]["outputs"]
        self.assertTrue(entries, "no outputs found in action.yml")
        self.assertTrue(rows, "no outputs table found in the README for action.yml")
        inputs, _ = self.found["action.yml"]["inputs"]
        self.assertTrue(
            [name for name, entry in inputs.items() if ONE_OF.search(entry.get("description", ""))],
            "no input of action.yml says 'One of:', so the values check reads nothing",
        )

    def test_every_input_has_a_row_and_every_row_an_input(self):
        for path, found in self.found.items():
            self.assertEqual(name_problems("input", *found["inputs"]), [], path)

    def test_every_output_has_a_row_and_every_row_an_output(self):
        for path, found in self.found.items():
            self.assertEqual(name_problems("output", *found["outputs"]), [], path)

    def test_the_defaults_match(self):
        for path, found in self.found.items():
            self.assertEqual(default_problems(*found["inputs"]), [], path)

    def test_every_value_an_input_accepts_is_in_its_row(self):
        for path, found in self.found.items():
            self.assertEqual(value_problems(*found["inputs"]), [], path)


ACTION = """\
name: An action
inputs:
  mode:
    description: "How to run. One of: fast, slow (lower case). More text."
    default: "fast"
  path:
    description: "Where"
    default: "."

outputs:
  count:
    description: "How many"
    value: ${{ steps.x.outputs.count }}
runs:
  using: composite
"""
README = """\
## An action

| Input | Default | Description |
|---|---|---|
| `mode` | `fast` | `fast` \\| `slow` |
| `path` | `.` | Where |

| Output | Value |
|---|---|
| `count` | How many |

## Next
"""


class Checker(unittest.TestCase):
    """The checks themselves: each kind of difference is found, and a matching pair is not."""

    def tables(self, action=ACTION, readme=README):
        section = readme_section(readme, "An action")
        return (
            (action_entries(action, "inputs"), readme_table(section, "Input")),
            (action_entries(action, "outputs"), readme_table(section, "Output")),
        )

    def test_a_matching_pair_has_no_problem(self):
        inputs, outputs = self.tables()
        self.assertEqual(sorted(inputs[0]), ["mode", "path"])
        self.assertEqual(sorted(inputs[1]), ["mode", "path"])
        self.assertEqual(name_problems("input", *inputs), [])
        self.assertEqual(name_problems("output", *outputs), [])
        self.assertEqual(default_problems(*inputs), [])
        self.assertEqual(value_problems(*inputs), [])

    def test_the_inputs_block_does_not_read_the_outputs(self):
        self.assertEqual(sorted(action_entries(ACTION, "outputs")), ["count"])
        self.assertNotIn("count", action_entries(ACTION, "inputs"))

    def test_a_missing_row_is_found(self):
        inputs, _ = self.tables(readme=README.replace("| `path` | `.` | Where |\n", ""))
        self.assertEqual(len(name_problems("input", *inputs)), 1)
        self.assertIn("path", name_problems("input", *inputs)[0])

    def test_a_row_for_an_input_that_does_not_exist_is_found(self):
        inputs, _ = self.tables(readme=README.replace("| `path` |", "| `old-name` |"))
        problems = name_problems("input", *inputs)
        self.assertEqual(len(problems), 2, problems)

    def test_another_default_is_found(self):
        inputs, _ = self.tables(readme=README.replace("| `path` | `.` |", "| `path` | `src` |"))
        self.assertEqual(len(default_problems(*inputs)), 1)

    def test_a_value_the_row_does_not_list_is_found(self):
        inputs, _ = self.tables(readme=README.replace("`fast` \\| `slow`", "`fast`"))
        problems = value_problems(*inputs)
        self.assertEqual(len(problems), 1, problems)
        self.assertIn("slow", problems[0])

    def test_an_escaped_pipe_does_not_split_a_cell(self):
        inputs, _ = self.tables()
        self.assertEqual(inputs[1]["mode"], ["`fast`", "`fast` \\| `slow`"])

    def test_a_section_that_is_not_there_has_no_table(self):
        self.assertEqual(readme_table(readme_section(README, "Missing"), "Input"), {})


if __name__ == "__main__":
    unittest.main()
