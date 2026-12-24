import type { Viewport } from "@xyflow/react";
import type { Workflow } from "./Workflow";
import type { TabSaveState } from "./TabSaveState";

export interface WorkspaceTab {
  id: string;
  workflowId: string;
  /**
   * The workspace the workflow lives in. Open tabs outlive a workspace switch,
   * so every view renders only the current workspace's tabs — a tab shown
   * under another workspace would send that workspace's id with this
   * workflow's id to the main process, which rejects the pair as not found.
   */
  workspaceId: string;
  name: string;
  /**
   * The server copy the tab's canvas is based on. A clean tab follows every
   * newer copy. With unsaved edits or a draft it takes a newer copy only when
   * its nodes, edges, variables, browser settings and selected environment
   * still match the base
   * (ignoring the environment when the workspace changed); otherwise this
   * stays the older base, so the next save reports a conflict.
   */
  workflow?: Workflow;
  /**
   * Unsaved canvas content, kept while the tab is not shown. Only the active
   * tab mounts a canvas, so switching away would otherwise drop it; the canvas
   * hydrates from this when the tab is shown again. Absent when the canvas
   * matched `workflow` as it left, and cleared by every save.
   */
  draft?: Workflow;
  isDirty: boolean;
  /**
   * A save's progress, for the status bar to report. Display-only, and absent
   * when none is in flight or refused: `isDirty` still says whether anything
   * remains unsaved. Set by `trackSaveState` around the canvas's save, and
   * cleared by the next successful one; `markClean` also drops a "failed"
   * one, since a tab that matches its workflow has nothing left unsaved.
   */
  saveState?: TabSaveState;
  /**
   * Where the canvas was left when this tab was last shown. A tab switch
   * unmounts the canvas (it is keyed by tab), so without this every tab would
   * reopen at the computed opening view instead of where the user was reading.
   * In memory only: a relaunch has no viewport to restore.
   */
  viewport?: Viewport;
}
