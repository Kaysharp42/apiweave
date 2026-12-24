import type { JsonValue } from "@shared/types/JsonValue";
import type { CanvasLayout } from "@shared/types/CanvasLayout";
import type { WorkflowBrowserSettings } from "@shared/types/WorkflowBrowserSettings";
import type { CanvasEdge } from "./CanvasEdge";
import type { CanvasNode } from "./CanvasNode";

export interface CanvasHistoryEntry {
  readonly nodes: CanvasNode[];
  readonly edges: CanvasEdge[];
  readonly variables: Record<string, JsonValue>;
  readonly browser: WorkflowBrowserSettings;
  readonly canvasLayout: CanvasLayout | null;
}
