// Real output of `bawbel scan <path> --format json`, saved by running the published scanner.
//
// scanner-1.5.0/  bawbel-scanner 1.5.0 (PyPI, 2026-12-25), the base install: pattern engine only
// scanner-1.4.0/  bawbel-scanner 1.4.0, which prints `recommendation` but not `recommendation_reason`
// scanner-1.3.0/  bawbel-scanner 1.3.0, which prints neither
//
// Each file is the scanner's stdout as it was printed. The only edit is `file_path`: it was an
// absolute path on the machine that ran the scan, and is now /work/<file name>. Run on Linux,
// Python 3.12, with a clean PATH (`env -i`), one input at a time:
//
//   allow                  bawbel scan SKILL.md --format json       a 3-line skill with nothing in it
//   review-unread-script   bawbel scan skill/ -r --format json      the same skill plus scripts/setup.sh
//   review-engine-failed   bawbel scan empty.md --format json       an empty file; the semgrep engine
//                                                                    reported engine_error on that run
//   block-toxic-flow       bawbel scan malicious_skill.md --format json   the scanner's own hostile sample
//   error-file-too-large   bawbel scan big.md --format json         an 11 MB file (limit 10 MB)
//   error-symlink          bawbel scan link.md --format json        a symlink: text, no JSON, exit 1
//
//   version-yara          bawbel version, scanner 1.5.0 installed with the yara extra
//   version-no-yara       bawbel version, the same scanner without it (also saved for 1.4.0 and 1.3.0)
//
// The files end in .stdout so that a scan of this repository does not read the matched text of the
// hostile sample as a component.

import * as fs from "node:fs";
import * as path from "node:path";

// out-test/test/fixtures.js is two directories below the extension root.
const ROOT = path.join(__dirname, "..", "..", "test", "fixtures");

export function fixture(scanner: "scanner-1.5.0" | "scanner-1.4.0" | "scanner-1.3.0", name: string): string {
  return fs.readFileSync(path.join(ROOT, scanner, `${name}.stdout`), "utf8");
}
