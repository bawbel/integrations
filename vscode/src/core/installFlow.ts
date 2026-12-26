/**
 * core/installFlow.ts: who may ask to install the CLI, and what is said while that is going on
 *
 * No `vscode` import, so `npm test` can run it. Everything that touches the editor or a process is
 * passed in as a port.
 *
 * CONTRIBUTING: Keep this free of `vscode` imports. A change to a message is a change to the tests.
 */

import { EngineCheck, InstallPlan, afterInstall, installQuestion } from "./install";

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

/**
 * This is the behaviour before the fix: one flag for "a question is open" and "an install is
 * running", and every request asks, a scan on save included.
 */
export class InstallFlow {
  private busy = false;

  constructor(private readonly ports: InstallPorts) {}

  get phase(): InstallPhase { return this.busy ? "running" : "idle"; }

  /** Ask, run the install command, and check what it left behind. Returns the CLI found, or null. */
  async request(_mayAsk: boolean): Promise<string | null> {
    const p = this.ports;
    if (this.busy) {
      p.tell("info", "Bawbel: an install is already running.");
      return null;
    }
    this.busy = true;
    try {
      const plan = await p.detect();
      if (!plan) {
        await p.showManual();
        return null;
      }
      if (!(await p.ask(installQuestion(plan)))) { return null; }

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
      this.busy = false;
      p.changed();
    }
  }
}
