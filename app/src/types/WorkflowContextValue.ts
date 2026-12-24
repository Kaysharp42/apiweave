import type { JsonValue } from "@shared/types/JsonValue";
import type { CanvasLayout } from "@shared/types/CanvasLayout";
import type { WorkflowBrowserSettings } from "@shared/types/WorkflowBrowserSettings";
import type { WorkflowVariables } from "./WorkflowVariables";

export interface WorkflowContextValue {
  workflowId: string | undefined;
  /** The workflow's stored browser language and time zone. */
  browser: WorkflowBrowserSettings;
  setBrowser: (browser: WorkflowBrowserSettings) => void;
  /** The workflow's stored variables: what a save writes. */
  variables: WorkflowVariables;
  /**
   * Stored variables plus the names the canvas's extractors define, for
   * display and pickers only. Never save this: extractor names are derived
   * from the graph and need no stored entry.
   */
  availableVariables: WorkflowVariables;
  setVariables: React.Dispatch<React.SetStateAction<WorkflowVariables>>;
  updateVariable: (varName: string, varValue: JsonValue) => void;
  deleteVariable: (varName: string) => void;
  deleteVariablesWithCleanup: (varNames: string[]) => void;
  updateVariables: (newVariables: WorkflowVariables) => void;
  /** How the canvas was last arranged: what a save writes. */
  canvasLayout: CanvasLayout | null;
  setCanvasLayout: (layout: CanvasLayout | null) => void;
  registerExtractors: (extractors: WorkflowVariables) => void;
  onVariablesDeletedRef: React.MutableRefObject<
    ((varNames: string[]) => void) | null
  >;
}
