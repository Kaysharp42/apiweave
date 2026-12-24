import type { JsonValue } from "@shared/types/JsonValue";
import type { CanvasLayout } from "@shared/types/CanvasLayout";
import type { WorkflowBrowserSettings } from "@shared/types/WorkflowBrowserSettings";
import type { WorkflowVariables } from "./WorkflowVariables";

export type WorkflowAction =
  | { type: "set-variables"; value: React.SetStateAction<WorkflowVariables> }
  | { type: "update-variable"; varName: string; varValue: JsonValue }
  | { type: "delete-variable"; varName: string }
  | { type: "delete-variables"; varNames: string[] }
  | { type: "update-variables"; value: WorkflowVariables }
  | { type: "register-extractors"; value: WorkflowVariables }
  | { type: "set-browser"; value: WorkflowBrowserSettings }
  | { type: "set-canvas-layout"; value: CanvasLayout | null };
