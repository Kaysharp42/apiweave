import type { CanvasActionType } from "./CanvasActionType";
import type { CanvasClipboard } from "./CanvasClipboard";
import type { NodeMenuRequest } from "./NodeMenuRequest";

export interface CanvasState {
  pendingAction: {
    type: CanvasActionType;
    nodeId?: string;
    timestamp: number;
  } | null;
  clipboard: CanvasClipboard | null;
  reloadWorkflowId: string | null;
  reloadVersion: number;
  /**
   * A Call workflow node asking for the callee's History, opened on the run
   * that call produced. Held as state rather than fired as an event because
   * the target canvas usually isn't mounted yet when the jump starts — it
   * reads this on mount and clears it.
   */
  pendingHistory: { workflowId: string; runId: string } | null;
  /**
   * A run the Runs tab (or, from R3, a Call workflow / project-page jump)
   * asked this workflow's canvas to load. Like `pendingHistory`, it is read by
   * the canvas that mounts after the request, which loads it once hydrated.
   */
  pendingRun: { workflowId: string; runId: string } | null;
  /** A Runs-tab row asking this workflow's canvas to rerun a failed run's branches. */
  pendingRerunFailed: { workflowId: string; runId: string } | null;
  /** The run each workflow's canvas is currently showing, by workflow id. */
  shownRuns: Readonly<Record<string, string>>;
  /**
   * A toolbar/command request to move focus into the Runs tab. Read once by
   * the panel and cleared, like `pendingFocus`.
   */
  pendingRunsFocus: boolean;
  /** A search result asking its workflow's canvas to select and frame a node; read on mount like `pendingHistory`. */
  pendingFocus: { workflowId: string; nodeId: string } | null;
  /** The node action menu currently open, or null. One at a time. */
  nodeMenu: NodeMenuRequest | null;
  openNodeMenu: (request: NodeMenuRequest) => void;
  closeNodeMenu: () => void;
  /** Ids of canvas nodes currently expanded. UI-only, never saved with the workflow. */
  expandedNodeIds: ReadonlySet<string>;
  setNodeExpanded: (nodeId: string, expanded: boolean) => void;
  /** Close the node menu and collapse every node — called when a canvas unmounts. */
  resetCanvasNodeUi: () => void;
  duplicateNode: (nodeId: string) => void;
  copyNode: (nodeId: string) => void;
  pasteNode: () => void;
  savePresetFromNode: (nodeId: string) => void;
  /** Rerun the workflow from this node on, reusing the latest run's results upstream. */
  runFromNode: (nodeId: string) => void;
  clearPendingAction: () => void;
  setClipboard: (clipboard: CanvasClipboard) => void;
  hydrateClipboard: () => void;
  openWorkflowHistory: (workflowId: string, runId: string) => void;
  clearPendingHistory: () => void;
  openWorkflowRun: (workflowId: string, runId: string) => void;
  clearPendingRun: () => void;
  requestRerunFailed: (workflowId: string, runId: string) => void;
  clearPendingRerunFailed: () => void;
  setShownRun: (workflowId: string, runId: string | null) => void;
  requestRunsFocus: () => void;
  clearPendingRunsFocus: () => void;
  focusNode: (workflowId: string, nodeId: string) => void;
  clearPendingFocus: () => void;
  signalWorkflowReload: (workflowId: string) => void;
  registerWorkflowReloadHandler: (
    workflowId: string,
    handler: () => void,
  ) => () => void;
  registerPendingActionHandler: (
    handler: (action: {
      type: CanvasActionType;
      nodeId?: string;
      timestamp: number;
    }) => void,
  ) => () => void;
}
