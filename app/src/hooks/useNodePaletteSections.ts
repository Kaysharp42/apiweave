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
import { NODE_KIND_NAMES, nodeKindName } from "../constants/NodeKinds";
import { presetDragTemplate } from "../utils/nodePresets";
import { configFromDraft, emptyDraft } from "../utils/browserStep";
import type {
  ImportedItem,
  NodePaletteItem,
  NodePaletteSection as NodePaletteSectionType,
} from "../types";

const HTTP_METHODS = ["GET", "POST", "PUT", "DELETE", "PATCH"] as const;

/** A node named by its kind, under the name every surface calls that kind. */
function kindItem(
  type: keyof typeof NODE_KIND_NAMES,
  description: string,
): NodePaletteItem {
  return { type, label: NODE_KIND_NAMES[type], description };
}

function browserItem(
  label: string,
  description: string,
  config: Record<string, unknown>,
): NodePaletteItem {
  return { type: "browser", label, description, config };
}

export const builtInNodePaletteSections: readonly NodePaletteSectionType[] = [
  {
    key: "http-requests",
    title: "HTTP requests",
    icon: Globe,
    nodes: HTTP_METHODS.map((method): NodePaletteItem => ({
      type: "http-request",
      label: `${method} request`,
      description: `Make a ${method} request`,
      method,
      config: { method },
    })),
  },
  {
    key: "streaming",
    title: "Streaming",
    icon: Radio,
    nodes: [
      kindItem("sse", "Listen for events, then trigger and assert"),
      kindItem("websocket", "Send messages and collect replies, then assert"),
    ],
  },
  {
    key: "grpc",
    title: "gRPC",
    icon: Waypoints,
    nodes: [kindItem("grpc", "Call a unary gRPC method")],
  },
  {
    key: "browser",
    title: "Browser",
    icon: Globe,
    nodes: [
      browserItem("Open a page", "Navigate to a URL", {
        action: "navigate",
        url: "{{env.BASE_URL}}/",
      }),
      browserItem(
        "Click",
        "Click a button, link or element",
        configFromDraft(emptyDraft("click")),
      ),
      browserItem(
        "Type into a field",
        "Fill a text field",
        configFromDraft(emptyDraft("fill")),
      ),
      browserItem(
        "Check text",
        "Wait until an element shows the expected text",
        configFromDraft(emptyDraft("expect-text")),
      ),
      browserItem(
        "Save a value",
        "Read text or an attribute into a variable",
        configFromDraft(emptyDraft("extract")),
      ),
    ],
  },
  {
    key: "control-flow",
    title: "Control flow",
    icon: GitBranch,
    nodes: [
      kindItem("delay", "Add a delay before next step"),
      kindItem("merge", "Merge parallel branches"),
      kindItem("workflow", "Run another workflow as a step"),
      kindItem("end", "Mark the end of workflow"),
    ],
  },
  {
    key: "validation",
    title: "Validation",
    icon: CheckCircle,
    nodes: [kindItem("assertion", "Assert on conditional expressions")],
  },
  {
    key: "annotations",
    title: "Annotations",
    icon: StickyNote,
    nodes: [kindItem("note", "Document a branch without running it")],
  },
  {
    key: "layout",
    title: "Layout",
    icon: Frame,
    nodes: [kindItem("group", "Organize related nodes")],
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
export function paletteDragData(item: NodePaletteItem): Record<string, string> {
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
    if (
      workspaceId &&
      loadedWorkspaceId === workspaceId &&
      presets.length > 0
    ) {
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
            description: nodeKindName(preset.nodeType),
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
          // `||`, not `??`: an empty label would drag a payload the canvas
          // drop ignores.
          label: item.label || item.url || "Request",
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
export function importedItemConfig(
  item: Partial<ImportedItem>,
): Record<string, unknown> {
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
