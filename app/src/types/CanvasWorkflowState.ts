import type { JsonValue } from "@shared/types/JsonValue";
import type { WorkflowBrowserSettings } from "@shared/types/WorkflowBrowserSettings";
import type { Edge, Node } from "@xyflow/react";
import type { WorkflowCanvasEdgeData } from "./WorkflowCanvasEdgeData";
import type { WorkflowCanvasNodeData } from "./WorkflowCanvasNodeData";

export interface CanvasWorkflowState {
  nodes: Node<WorkflowCanvasNodeData>[];
  edges: Edge<WorkflowCanvasEdgeData>[];
  variables: Record<string, JsonValue>;
  browser: WorkflowBrowserSettings;
  selectedEnvironmentId: string | null;
}
