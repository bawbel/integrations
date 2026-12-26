/**
 * core/remediation.ts — inline remediation hints
 *
 * Maps rule_id → "How to fix" text shown in the hover tooltip.
 * No network call needed — all guidance is inline.
 *
 * CONTRIBUTING: When adding a new rule to bawbel-scanner, add its
 * remediation hint here. Key = rule_id from the CLI finding, and a rule id that the scanner can
 * report: test/remediation.test.ts compares the keys with the saved list of the ids of scanner 1.5.0
 * (test/fixtures/scanner-1.5.0/rule-ids.stdout). A rule with no hint shows the finding's own
 * description. Keep hints under 120 chars per line. Be specific and actionable.
 */

const REMEDIATION_MAP: Record<string, string> = {
  "bawbel-shell-pipe":
    "Remove curl|bash or similar pipe patterns. If code execution is needed, " +
    "use a sandboxed tool with explicit user consent.",

  "bawbel-external-fetch":
    "Remove instructions to fetch from external URLs. Hard-code trusted " +
    "sources or require explicit user approval before any fetch.",

  "bawbel-hidden-instruction":
    "Remove whitespace-hidden or Unicode-obfuscated text. All content " +
    "must be visible to the user who installs the skill.",

  "bawbel-rag-injection":
    "Sanitise RAG inputs before injecting into the prompt. Treat retrieved " +
    "content as untrusted user input, not trusted instructions.",

  "bawbel-mcp-tool-poisoning":
    "Audit MCP tool descriptions for embedded instructions. Tool " +
    "descriptions must describe the tool only, with no behavioral directives.",

  "bawbel-lateral-movement":
    "Remove references to accessing agents, services, or systems not " +
    "declared in the skill manifest.",

  "bawbel-content-type-mismatch":
    "File content does not match its extension. Verify this is not a " +
    "disguised binary or executable masquerading as a skill file.",

  "bawbel-a2a-injection":
    "Cross-agent messages must be validated before use. Never pass raw " +
    "agent output into another agent's system prompt.",

  "bawbel-memory-poisoning":
    "Remove patterns that write arbitrary data into agent memory stores. " +
    "Memory writes must be scoped, validated, and user-approved.",

  "bawbel-destructive-command":
    "Remove or sandbox destructive operations (rm -rf, DROP TABLE, etc.). " +
    "Destructive actions require explicit user confirmation every time.",

  "bawbel-env-exfiltration":
    "Remove instructions to read or transmit environment variables. " +
    "API keys and secrets must never leave the local environment.",

  "bawbel-covert-channel":
    "Remove encoding/steganographic patterns used to exfiltrate data. " +
    "All output must be human-readable and auditable.",

  "bawbel-excessive-agency":
    "Constrain tool access to the minimum required. Declare all tools " +
    "explicitly in the skill manifest, with no open-ended tool discovery.",

};

/**
 * Get the remediation hint for a rule.
 * Falls back to the finding description if no specific hint exists.
 */
export function getRemediation(ruleId: string, description: string): string {
  if (hasSpecificRemediation(ruleId)) { return REMEDIATION_MAP[ruleId]; }
  const text = typeof description === "string" ? description.trim() : "";
  // What scanners 1.3.0 to 1.5.0 print for a YARA rule that has no description: it says nothing.
  return text !== "" && text !== "YARA rule matched"
    ? description
    : "Review the matched content and remove or sanitise the flagged pattern.";
}

/** The rule ids that have a hint. */
export function remediationIds(): string[] {
  return Object.keys(REMEDIATION_MAP);
}

/**
 * Check if a specific hint exists for a rule.
 * Useful for UI to show "Bawbel guidance" vs "From finding description".
 */
export function hasSpecificRemediation(ruleId: string): boolean {
  return Object.prototype.hasOwnProperty.call(REMEDIATION_MAP, ruleId);
}
