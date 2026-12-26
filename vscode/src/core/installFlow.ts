/**
 * core/installFlow.ts: who may ask to install the CLI, and what is said while that is going on
 *
 * No `vscode` import, so `npm test` can run it. Everything that touches the editor or a process is
 * passed in as a port.
 *
 * Two rules:
 *   - A request that may not ask (a scan on save) does nothing and says nothing. Only the start-up
 *     check and a command the person starts may ask.
 *   - "A message is open" and "an install is running" are different. A second request that finds a
 *     question or message still open says that it is waiting for an answer. "Already running" is
 *     said only while the install command runs.
 *
 * CONTRIBUTING: Keep this free of `vscode` imports. A change to a message is a change to the tests.
 */

import { EngineCheck, InstallPlan, afterInstall, installQuestion } from "./install";

/**
 * idle      nothing is going on
 * checking  looking for pipx or uv
 * asking    the question, or the message about neither tool, is on the screen
 * running   the install command runs
 */
export type InstallPhase = "idle" | "checking" | "asking" | "running";

export interface InstallPorts {
  detect():                      Promise<InstallPlan | null>;   // pipx or uv, or neither
  ask(question: string):         Promise<boolean>;              // true only for "Install"
  showManual():                  Promise<void>;                 // neither tool: the command and the link
  run(plan: InstallPlan):        Promise<boolean>;              // the install command
  find():                        Promise<string | null>;        // the CLI the extension will run
  engines(bawbelPath: string):   Promise<EngineCheck>;          // `bawbel version`, read
  tell(level: "info" | "warning" | "error", text: string): void;
  installing():                  void;                          // the install command is about to run
  changed():                     void;                          // the status bar may need a refresh
}

/** What a request that finds the flow busy says. The three phases are told apart on purpose. */
const BUSY: Record<Exclude<InstallPhase, "idle">, string> = {
  checking: "Bawbel: still looking for pipx or uv.",
  asking:   "Bawbel: a message about installing the CLI is still open, waiting for an answer.",
  running:  "Bawbel: an install is already running.",
};

export class InstallFlow {
  private current: InstallPhase = "idle";

  constructor(private readonly ports: InstallPorts) {}

  get phase(): InstallPhase { return this.current; }

  /**
   * Ask, run the install command, and check what it left behind. Returns the CLI found, or null.
   * `mayAsk` is false for a scan on save: nothing is asked, said or started.
   */
  async request(mayAsk: boolean): Promise<string | null> {
    if (!mayAsk) { return null; }

    const p = this.ports;
    if (this.current !== "idle") {
      p.tell("info", BUSY[this.current]);
      return null;
    }

    this.current = "checking";
    try {
      const plan = await p.detect();
      this.current = "asking";
      if (!plan) {
        await p.showManual();
        return null;
      }
      if (!(await p.ask(installQuestion(plan)))) { return null; }

      this.current = "running";
      p.installing();
      if (!(await p.run(plan))) {
        p.tell("error", `Bawbel: the install command failed (${plan.display}). See the Output panel.`);
        return null;
      }

      const found = await p.find();
      if (!found) {
        p.tell(
          "warning",
          `Bawbel: the install command finished (${plan.display}), but the extension cannot find bawbel. ` +
          "Check that the folder where it installs programs is on the PATH."
        );
        return null;
      }

      const notice = afterInstall(await p.engines(found), found);
      p.tell(notice.level, notice.text);
      return found;
    } finally {
      this.current = "idle";
      p.changed();
    }
  }
}
