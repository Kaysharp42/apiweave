import { useCallback } from "react";
import type { Node, XYPosition } from "@xyflow/react";
import type { CanvasNode, CanvasNodeTemplate } from "../types";
import { configFromDraft, emptyDraft } from "../utils/browserStep";
import {
  adoptIntoFrame,
  FRAME_FALLBACK_HEIGHT,
  FRAME_FALLBACK_WIDTH,
  frameContainingNode,
} from "../utils/canvasGroups";

interface NodeConfig {
  [key: string]: unknown;
  method?: string;
  url?: string;
  queryParams?: unknown[];
  pathVariables?: unknown[];
  headers?: unknown[];
  cookies?: unknown[];
  body?: string;
  timeout?: number;
  assertions?: unknown[];
  duration?: number;
  mergeStrategy?: string;
  conditions?: unknown[];
}

function getDefaultConfig(type: string): NodeConfig {
  switch (type) {
    case "http-request":
      return {
        method: "GET",
        url: "",
        queryParams: [],
        pathVariables: [],
        headers: [],
        cookies: [],
        body: "",
        timeout: 30,
      };
    case "sse":
      return {
        url: "",
        queryParams: [],
        headers: [],
        timeout: 30,
        followRedirects: true,
        sslVerify: true,
        maxEvents: 1,
        finishConditions: [],
        extractors: {},
      };
    case "websocket":
      return {
        url: "",
        queryParams: [],
        headers: [],
        subprotocols: [],
        messages: [],
        timeout: 30,
        maxMessages: 1,
        finishConditions: [],
        sslVerify: true,
      };
    case "grpc":
      return {
        callType: "unary",
        target: "",
        tls: false,
        sslVerify: true,
        service: "",
        method: "",
        message: "{}",
        metadata: [],
        deadline: 30,
        schemaSource: "reflection",
        extractors: {},
      };
    case "browser":
      return configFromDraft(emptyDraft("navigate"));
    case "assertion":
      return { assertions: [] };
    case "delay":
      return { duration: 1000 };
    case "merge":
      return { mergeStrategy: "all", conditions: [] };
    case "note":
      return { content: "" };
    default:
      return {};
  }
}

export function createCanvasNode(
  template: CanvasNodeTemplate,
  position: XYPosition,
): CanvasNode {
  const config = { ...getDefaultConfig(template.type), ...template.config };
  const node: CanvasNode = {
    id: `${template.type}-${Date.now()}`,
    type: template.type,
    position,
    data: {
      label: template.label,
      config,
    },
  };
  if (template.type === "group") {
    node.width = FRAME_FALLBACK_WIDTH;
    node.height = FRAME_FALLBACK_HEIGHT;
    node.dragHandle = ".aw-group-handle";
  }
  return node;
}

/** The default config of `type` with a drag payload's own config laid over it, and the label it carries (null when it carries none or is for another type). */
function parseTemplate(templateJson: string, type: string) {
  let config = getDefaultConfig(type);
  let label: string | null = null;
  try {
    const parsed = JSON.parse(templateJson) as {
      type?: string;
      config?: NodeConfig;
      label?: string;
    };
    if (parsed && parsed.type === type) {
      if (parsed.config) {
        config = { ...config, ...parsed.config };
      }
      if (parsed.label) label = parsed.label;
    }
  } catch {
    // ignore bad template
  }
  return { config, label };
}

/**
 * What a palette drag dropped, or null when the payload is not one. A palette
 * drag always carries the label its row shows; a payload without one drops
 * nothing.
 */
function readPaletteDrop(dataTransfer: DataTransfer) {
  const type = dataTransfer.getData("application/reactflow");
  const method =
    dataTransfer.getData("application/reactflow-method") || undefined;
  const templateJson = dataTransfer.getData(
    "application/reactflow-node-template",
  );
  if (!type || !templateJson) return null;

  const { config, label } = parseTemplate(templateJson, type);
  return label === null ? null : { type, method, label, config };
}

interface UseCanvasDropParams {
  reactFlowInstanceRef: React.MutableRefObject<{
    screenToFlowPosition: (coords: { x: number; y: number }) => XYPosition;
  } | null> | null;
  setNodes: (updater: (nds: Node[]) => Node[]) => void;
}

interface UseCanvasDropResult {
  onDrop: (event: React.DragEvent) => void;
  onDragOver: (event: React.DragEvent) => void;
}

export default function useCanvasDrop({
  reactFlowInstanceRef,
  setNodes,
}: UseCanvasDropParams): UseCanvasDropResult {
  const onDragOver = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  }, []);

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();

      const drop = readPaletteDrop(event.dataTransfer);
      if (!drop) {
        return;
      }
      const { type, method, label, config } = drop;

      const instance = reactFlowInstanceRef?.current;
      if (!instance) {
        return;
      }

      const position = instance.screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      });

      if (method && type === "http-request") {
        config.method = method;
      }

      const newNode = createCanvasNode(
        {
          type,
          label,
          config,
        },
        position,
      );

      setNodes((nds) => {
        const next = [...nds, newNode];
        return adoptIntoFrame(
          next,
          newNode.id,
          frameContainingNode(next, newNode.id),
        );
      });
    },
    [reactFlowInstanceRef, setNodes],
  );

  return { onDrop, onDragOver };
}
