import type { WorkflowVariables } from "./WorkflowVariables";
import type { CanvasLayout } from "@shared/types/CanvasLayout";
import type { WorkflowBrowserSettings } from "@shared/types/WorkflowBrowserSettings";

export interface WorkflowState {
  variables: WorkflowVariables;
  /** The browser language and time zone the workflow stores. */
  browser: WorkflowBrowserSettings;
  /**
   * The variables the canvas's extractors define, keyed by name. Derived from
   * the graph and kept apart from `variables`, which is what a save writes.
   */
  extractorVariables: WorkflowVariables;
  /** How the canvas was last arranged; a save writes it. */
  canvasLayout: CanvasLayout | null;
}
