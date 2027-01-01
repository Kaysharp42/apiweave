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
   * A run the Runs tab, a Call workflow node or the project page asked this
   * workflow's canvas to load. Held as state rather than fired as an event
   * because the target canvas usually isn't mounted yet when the jump starts:
   * it reads this on mount, loads the run once hydrated, and the Runs tab
   * releases it after opening the run view.
   */
  pendingRun: { workflowId: string; runId: string } | null;
  /**
   * The Runs tab asking this workflow's canvas to rerun a failed run's
   * branches. With `openRerun` (the run view's own button) the canvas opens
   * the new run in the Runs tab through `openWorkflowRun` once it starts.
   */
  pendingRerunFailed: {
    workflowId: string;
    runId: string;
    openRerun: boolean;
  } | null;
  /** The run each workflow's canvas is currently showing, by workflow id. */
  shownRuns: Readonly<Record<string, string>>;
  /**
   * A toolbar/command request to move focus into the Runs tab. Read once by
   * the panel and cleared, like `pendingFocus`.
   */
  pendingRunsFocus: boolean;
  /** A search result asking its workflow's canvas to select and frame a node; read on mount like `pendingRun`. */
  pendingFocus: { workflowId: string; nodeId: string } | null;
  /** The node action menu currently open, or null. One at a time. */
  nodeMenu: NodeMenuRequest | null;
  openNodeMenu: (request: NodeMenuRequest) => void;
  closeNodeMenu: () => void;
  /** Ids of canvas nodes currently expanded. UI-only, never saved with the workflow. */
  expandedNodeIds: ReadonlySet<string>;
  setNodeExpanded: (nodeId: string, expanded: boolean) => void;
  /** The step just opened by its arrow, for the canvas to bring into view if clipped. */
  revealExpandedNodeId: string | null;
  setRevealExpandedNode: (nodeId: string | null) => void;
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
  openWorkflowRun: (workflowId: string, runId: string) => void;
  clearPendingRun: () => void;
  requestRerunFailed: (
    workflowId: string,
    runId: string,
    openRerun?: boolean,
  ) => void;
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
