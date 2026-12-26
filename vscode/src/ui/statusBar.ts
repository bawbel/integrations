/**
 * ui/statusBar.ts: status bar item manager
 *
 * Single place that owns the Bawbel status bar item.
 * Call update() with a StatusState to change it. Never set text directly.
 *
 * The words and colours are chosen by viewOf() in core/verdict.ts, which has no `vscode` import
 * and is tested. This file only applies them.
 *
 * CONTRIBUTING: Adding a new state? Add it to StatusState in core/types.ts, then to viewOf().
 * Keep labels short: status bar space is limited.
 */

import * as vscode from "vscode";
import { StatusState } from "../core/types";
import { viewOf } from "../core/verdict";

export class StatusBarManager {
  private item: vscode.StatusBarItem;

  constructor() {
    this.item          = vscode.window.createStatusBarItem(
      vscode.StatusBarAlignment.Left, 100
    );
    this.item.command  = "bawbel.scanFile";
    this.update("notscanned", 0, ["Nothing has been scanned in this session."]);
    this.item.show();
  }

  /**
   * @param state  - what to show
   * @param count  - findings to show, for the states that print a number
   * @param detail - lines for the tooltip: the reason, which engines ran, and so on
   */
  update(state: StatusState, count: number = 0, detail: string[] = []): void {
    const config  = vscode.workspace.getConfiguration("bawbel");
    if (!config.get<boolean>("showStatusBar", true)) {
      this.item.hide();
      return;
    }

    const view = viewOf(state, count, detail);
    this.item.text            = view.text;
    this.item.tooltip         = view.tooltip;
    this.item.color           = undefined;
    this.item.backgroundColor =
      view.background === "warning" ? new vscode.ThemeColor("statusBarItem.warningBackground")
      : view.background === "error" ? new vscode.ThemeColor("statusBarItem.errorBackground")
      : undefined;

    this.item.show();
  }

  dispose(): void {
    this.item.dispose();
  }
}
