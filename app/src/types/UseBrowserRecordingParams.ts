import type { MutableRefObject } from "react";
import type { WorkflowBrowserSettings } from "@shared/types/WorkflowBrowserSettings";
import type { BrowserAdoption } from "./BrowserAdoption";
import type { CanvasEdge } from "./CanvasEdge";
import type { CanvasNode } from "./CanvasNode";

export interface UseBrowserRecordingParams {
  readonly workflowId: string | undefined;
  readonly workspaceId: string | undefined;
  readonly environmentId: string | null;
  readonly isHydrated: boolean;
  readonly isRunning: boolean;
  /** The canvas's latest graph, which a save reads; updated before `setNodes` like every other programmatic edit. */
  readonly nodesRef: MutableRefObject<CanvasNode[]>;
  readonly edgesRef: MutableRefObject<CanvasEdge[]>;
  readonly setNodes: (nodes: CanvasNode[]) => void;
  readonly setEdges: (edges: CanvasEdge[]) => void;
  /** Adopt the browser settings a first recording ran with, filling only missing fields; returns the stored values and whether anything was added. */
  readonly adoptBrowser: (settings: WorkflowBrowserSettings) => BrowserAdoption;
  /** Saves pending edits: a recording starts on the stored workflow, as a run does. */
  readonly saveWorkflowRef: MutableRefObject<((silent: boolean) => Promise<boolean>) | null>;
  /** Opens the Map chapter holding a step, so it is on screen; does nothing in other layouts. */
  readonly revealStep: (nodeId: string) => void;
  /** Bumped when a server snapshot re-hydrates or replaces the canvas; defaults to 0. */
  readonly resetKey?: number;
}
