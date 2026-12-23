import type { WorkflowVariables } from "./WorkflowVariables";
import type { CanvasLayout } from "@shared/types/CanvasLayout";

export interface WorkflowState {
  variables: WorkflowVariables;
  /**
   * The variables the canvas's extractors define, keyed by name. Derived from
   * the graph and kept apart from `variables`, which is what a save writes.
   */
  extractorVariables: WorkflowVariables;
  /** How the canvas was last arranged; a save writes it. */
  canvasLayout: CanvasLayout | null;
}
