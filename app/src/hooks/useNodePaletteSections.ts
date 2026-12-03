import { useMemo } from "react";
import {
  Bookmark,
  CheckCircle,
  Frame,
  GitBranch,
  Globe,
  Package,
  Radio,
  StickyNote,
  Waypoints,
} from "lucide-react";
import { usePalette } from "../contexts/PaletteContext";
import useNodePresetStore from "../stores/NodePresetStore";
import { useWorkspacePresets } from "./useWorkspacePresets";
import { NODE_MODAL_TYPE_LABELS } from "../utils/nodeModalMeta";
import { presetDragTemplate } from "../utils/nodePresets";
import { configFromDraft, emptyDraft } from "../utils/browserStep";
import type {
  ImportedItem,
  NodePaletteItem,
  NodePaletteSection as NodePaletteSectionType,
} from "../types";

export const builtInNodePaletteSections: readonly NodePaletteSectionType[] = [
  {
    key: "http-requests",
    title: "HTTP requests",
    icon: Globe,
    nodes: [
      {
        type: "http-request",
        label: "GET request",
        description: "Make a GET request",
        method: "GET",
        config: { method: "GET" },
      },
      {
        type: "http-request",
        label: "POST request",
        description: "Make a POST request",
        method: "POST",
        config: { method: "POST" },
      },
      {
        type: "http-request",
        label: "PUT request",
        description: "Make a PUT request",
        method: "PUT",
        config: { method: "PUT" },
      },
      {
        type: "http-request",
        label: "DELETE request",
        description: "Make a DELETE request",
        method: "DELETE",
        config: { method: "DELETE" },
      },
      {
        type: "http-request",
        label: "PATCH request",
        description: "Make a PATCH request",
        method: "PATCH",
        config: { method: "PATCH" },
      },
    ],
  },
  {
    key: "streaming",
    title: "Streaming",
    icon: Radio,
    nodes: [
      {
        type: "sse",
        label: "SSE Stream",
        description: "Listen for events, then trigger and assert",
      },
      {
        type: "websocket",
        label: "WebSocket",
        description: "Send messages and collect replies, then assert",
      },
    ],
  },
  {
    key: "grpc",
    title: "gRPC",
    icon: Waypoints,
    nodes: [
      {
        type: "grpc",
        label: "gRPC Call",
        description: "Call a unary gRPC method",
      },
    ],
  },
  {
    key: "browser",
    title: "Browser",
    icon: Globe,
    nodes: [
      {
        type: "browser",
        label: "Open a page",
        description: "Navigate to a URL",
        config: { action: "navigate", url: "{{env.BASE_URL}}/" },
      },
      {
        type: "browser",
        label: "Click",
        description: "Click a button, link or element",
        config: configFromDraft(emptyDraft("click")),
      },
      {
        type: "browser",
        label: "Type into a field",
        description: "Fill a text field",
        config: configFromDraft(emptyDraft("fill")),
      },
      {
        type: "browser",
        label: "Check text",
        description: "Wait until an element shows the expected text",
        config: configFromDraft(emptyDraft("expect-text")),
      },
      {
        type: "browser",
        label: "Save a value",
        description: "Read text or an attribute into a variable",
        config: configFromDraft(emptyDraft("extract")),
      },
    ],
  },
  {
    key: "control-flow",
    title: "Control flow",
    icon: GitBranch,
    nodes: [
      {
        type: "delay",
        label: "Delay",
        description: "Add a delay before next step",
      },
      { type: "merge", label: "Merge", description: "Merge parallel branches" },
      {
        type: "workflow",
        label: "Call Workflow",
        description: "Run another workflow as a step",
      },
      { type: "end", label: "End", description: "Mark the end of workflow" },
    ],
  },
  {
    key: "validation",
    title: "Validation",
    icon: CheckCircle,
    nodes: [
      {
        type: "assertion",
        label: "Assertion",
        description: "Assert on conditional expressions",
      },
    ],
  },
  {
    key: "annotations",
    title: "Annotations",
    icon: StickyNote,
    nodes: [
      {
        type: "note",
        label: "Note",
        description: "Document a branch without running it",
      },
    ],
  },
  {
    key: "layout",
    title: "Layout",
    icon: Frame,
    nodes: [
      {
        type: "group",
        label: "Group Frame",
        description: "Organize related nodes",
      },
    ],
  },
];

/**
 * The DataTransfer payload a palette item drags as.
 *
 * The template always carries the item's own label, whether or not it carries a
 * config: a drop must read exactly like the click that adds the same item from
 * the palette or the right-click menu, and the label is the one part of the
 * payload that cannot be reconstructed from the type (`GET request` versus
 * `POST request`, a preset's own name).
 */
export function paletteDragData(
  item: NodePaletteItem,
): Record<string, string> {
  const data: Record<string, string> = {
    "application/reactflow": item.type,
  };
  if (item.method) {
    data["application/reactflow-method"] = item.method;
  }
  data["application/reactflow-node-template"] = JSON.stringify({
    type: item.type,
    label: item.label,
    ...(item.config ? { config: item.config } : {}),
  });
  return data;
}

/**
 * The label a drop gets when its payload carries none: the catalogue's own
 * label for that kind, so the fallback can never drift from the palette or the
 * context menu. HTTP is matched by method because the palette carries five of
 * them; every other kind has one entry.
 */
export function defaultNodeLabel(type: string, method?: string): string {
  for (const section of builtInNodePaletteSections) {
    for (const item of section.nodes) {
      if (item.type !== type) continue;
      if (
        type === "http-request" &&
        method !== undefined &&
        item.method !== method
      ) {
        continue;
      }
      return item.label;
    }
  }
  return type
    .replace("-", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

/**
 * The palette's node catalogue: built-ins, the workspace's saved presets and
 * any imported OpenAPI groups. Shared by the side panel and the canvas
 * right-click menu so both stay in step.
 */
export function useNodePaletteSections(
  workspaceId: string,
): NodePaletteSectionType[] {
  const { importedGroups } = usePalette();
  const presets = useNodePresetStore((state) => state.presets);
  const loadedWorkspaceId = useNodePresetStore(
    (state) => state.loadedWorkspaceId,
  );

  useWorkspacePresets(workspaceId);

  return useMemo<NodePaletteSectionType[]>(() => {
    const sections = [...builtInNodePaletteSections];
    if (workspaceId && loadedWorkspaceId === workspaceId && presets.length > 0) {
      sections.push({
        key: "saved-presets",
        title: "Saved presets",
        icon: Bookmark,
        nodes: presets.map((preset): NodePaletteItem => {
          const template = presetDragTemplate(preset);
          const method = template.config.method;
          return {
            type: preset.nodeType,
            label: preset.name,
            description: NODE_MODAL_TYPE_LABELS[preset.nodeType] ?? "Node",
            ...(preset.nodeType === "http-request" && typeof method === "string"
              ? { method }
              : {}),
            config: template.config,
            presetId: preset.presetId,
          };
        }),
      });
    }

    importedGroups.forEach((group) => {
      const items = group.items as Partial<ImportedItem>[];
      sections.push({
        key: `imported-${group.id}`,
        title: group.title,
        icon: Package,
        nodes: items.map((item): NodePaletteItem => ({
          type: "http-request",
          label: item.label ?? item.url ?? "Request",
          description: item.url ?? "",
          method: item.method ?? "GET",
          config: importedItemConfig(item),
        })),
      });
    });
    return sections;
  }, [importedGroups, loadedWorkspaceId, presets, workspaceId]);
}

/**
 * The node config an imported request drops as. Only keys the node schema
 * accepts: a `null` openapiMeta made the dropped node fail every save.
 */
export function importedItemConfig(item: Partial<ImportedItem>): Record<string, unknown> {
  return {
    method: item.method ?? "GET",
    url: item.url ?? "",
    queryParams: item.queryParams ?? "",
    pathVariables: item.pathVariables ?? "",
    headers: item.headers ?? "",
    cookies: item.cookies ?? "",
    body: item.body ?? "",
    timeout: item.timeout ?? 30,
    ...(item.openapiMeta ? { openapiMeta: item.openapiMeta } : {}),
    ...(item.responseSchemas ? { responseSchemas: item.responseSchemas } : {}),
  };
}

/** Keep only nodes whose label, method or description matches `query`. */
export function filterNodeSections(
  sections: readonly NodePaletteSectionType[],
  query: string,
): NodePaletteSectionType[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...sections];
  return sections.reduce<NodePaletteSectionType[]>((kept, section) => {
    const nodes = section.nodes.filter(
      (node) =>
        node.label.toLowerCase().includes(needle) ||
        (node.method?.toLowerCase().includes(needle) ?? false) ||
        node.description.toLowerCase().includes(needle),
    );
    if (nodes.length > 0) kept.push({ ...section, nodes });
    return kept;
  }, []);
}
