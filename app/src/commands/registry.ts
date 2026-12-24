import type { CanvasLayout } from "@shared/types/CanvasLayout";
import { CANVAS_LAYOUTS } from "../constants/CanvasLayouts";
import { shortcutLabel } from "../constants/keyboardShortcuts";
import { NODE_KIND_NAMES } from "../constants/NodeKinds";
import { configFromDraft, emptyDraft } from "../utils/browserStep";
import type {
  CanvasCommand,
  CanvasCommandActions,
  CanvasNodeTemplate,
} from "../types";

const nodeCommands: readonly CanvasNodeTemplate[] = [
  {
    type: "http-request",
    label: "GET request",
    config: { method: "GET" },
  },
  {
    type: "http-request",
    label: "POST request",
    config: { method: "POST" },
  },
  {
    type: "http-request",
    label: "PUT request",
    config: { method: "PUT" },
  },
  {
    type: "http-request",
    label: "DELETE request",
    config: { method: "DELETE" },
  },
  {
    type: "http-request",
    label: "PATCH request",
    config: { method: "PATCH" },
  },
  {
    type: "sse",
    label: NODE_KIND_NAMES.sse,
    config: { maxEvents: 1, timeout: 30 },
  },
  {
    type: "websocket",
    label: NODE_KIND_NAMES.websocket,
    config: { maxMessages: 1, timeout: 30 },
  },
  { type: "grpc", label: NODE_KIND_NAMES.grpc },
  {
    type: "browser",
    label: NODE_KIND_NAMES.browser,
    config: configFromDraft(emptyDraft("navigate")),
  },
  { type: "assertion", label: NODE_KIND_NAMES.assertion },
  { type: "delay", label: NODE_KIND_NAMES.delay },
  { type: "merge", label: NODE_KIND_NAMES.merge },
  { type: "workflow", label: NODE_KIND_NAMES.workflow },
  { type: "end", label: NODE_KIND_NAMES.end },
];

export function createCanvasCommandRegistry(
  actions: CanvasCommandActions,
): readonly CanvasCommand[] {
  const commands: CanvasCommand[] = [
    {
      id: "workflow.save",
      title: "Save workflow",
      group: "Workflow",
      keywords: ["save", "persist"],
      shortcut: shortcutLabel("save"),
      when: () => actions.isHydrated,
      run: actions.save,
    },
    {
      id: "workflow.run",
      title: "Run workflow",
      group: "Workflow",
      keywords: ["run", "execute", "test"],
      shortcut: shortcutLabel("run"),
      when: () => actions.isHydrated && !actions.isRunning,
      run: actions.run,
    },
    {
      id: "workflow.history",
      title: "Show runs",
      group: "Workflow",
      keywords: ["history", "runs", "previous", "timeline"],
      when: () => actions.isHydrated,
      run: actions.openRuns,
    },
    {
      id: "canvas.auto-layout",
      title: "Auto-layout canvas",
      group: "Canvas",
      keywords: ["layout", "arrange", "diagram"],
      when: () => actions.isHydrated,
      run: actions.autoLayout,
    },
    ...(Object.keys(CANVAS_LAYOUTS) as CanvasLayout[]).map(
      (layout): CanvasCommand => ({
        id: `canvas.arrange-${layout}`,
        title: CANVAS_LAYOUTS[layout].command,
        group: "Canvas",
        keywords: ["layout", "arrange", layout],
        when: () => actions.isHydrated,
        run: () => actions.arrange(layout),
      }),
    ),
    {
      id: "canvas.close-chapters",
      title: "Close all chapters",
      group: "Canvas",
      keywords: ["map", "chapters", "fold", "collapse"],
      when: () => actions.isHydrated && actions.isMap,
      run: actions.closeAllChapters,
    },
    {
      id: "canvas.json-editor",
      title: "Open JSON editor",
      group: "Canvas",
      keywords: ["json", "editor", "source"],
      shortcut: shortcutLabel("toggleJsonEditor"),
      when: () => actions.isHydrated,
      run: actions.openJsonEditor,
    },
    {
      id: "canvas.import",
      title: "Import nodes",
      group: "Canvas",
      keywords: ["import", "openapi", "curl"],
      when: () => actions.isHydrated,
      run: actions.openImport,
    },
    {
      id: "canvas.undo",
      title: "Undo",
      group: "Canvas",
      keywords: ["undo", "history", "revert"],
      shortcut: shortcutLabel("undo"),
      when: () => actions.canUndo,
      run: actions.undo,
    },
    {
      id: "canvas.redo",
      title: "Redo",
      group: "Canvas",
      keywords: ["redo", "history", "repeat"],
      shortcut: shortcutLabel("redo"),
      when: () => actions.canRedo,
      run: actions.redo,
    },
    {
      id: "canvas.group",
      title: "Group selected nodes",
      group: "Canvas",
      keywords: ["group", "frame", "selection"],
      shortcut: shortcutLabel("group"),
      when: () => actions.isHydrated,
      run: actions.group,
    },
    {
      id: "canvas.ungroup",
      title: "Ungroup selected nodes",
      group: "Canvas",
      keywords: ["ungroup", "frame", "selection"],
      shortcut: shortcutLabel("ungroup"),
      when: () => actions.isHydrated,
      run: actions.ungroup,
    },
    {
      id: "canvas.lock",
      title: actions.isLocked ? "Unlock camera" : "Lock camera",
      group: "Canvas",
      keywords: ["lock", "camera", "pan"],
      when: () => true,
      run: actions.toggleLock,
    },
    {
      id: "canvas.snap-to-grid",
      title: actions.snapToGrid ? "Disable snap to grid" : "Enable snap to grid",
      group: "Canvas",
      keywords: ["snap", "grid", "align"],
      when: () => true,
      run: actions.toggleSnapToGrid,
    },
    {
      id: "canvas.edit-node",
      title: "Edit selected node",
      group: "Canvas",
      keywords: ["edit", "open", "node", "inspect", "details", "focus"],
      when: () => actions.isHydrated,
      run: actions.editSelectedNode,
    },
    {
      id: "workspace.switch",
      title: "Switch workspace or branch",
      group: "Workspace",
      keywords: ["workspace", "branch", "repository", "git"],
      shortcut: shortcutLabel("switchBranch"),
      when: () => true,
      run: actions.switchWorkspace,
    },
    {
      id: "workspace.new-branch",
      title: "New branch",
      group: "Workspace",
      keywords: ["branch", "create", "git"],
      when: () => actions.canBranch,
      run: actions.newBranch,
    },
    {
      id: "help.tutorials",
      title: "Open tutorials",
      group: "Help",
      keywords: ["learn", "guide", "tour", "help"],
      when: () => actions.isHydrated,
      run: actions.openTutorials,
    },
  ];

  return [
    ...commands,
    ...nodeCommands.map(
      (template): CanvasCommand => ({
        id: `node.add.${template.label.toLowerCase().replaceAll(" ", "-")}`,
        // The kind name keeps its own capital (it is the palette's name for the
        // kind), so "node" closes the phrase: "Add Call workflow node", never a
        // bare "Add Call workflow" that reads as two verbs.
        title: `Add ${template.label} node`,
        group: "Add node",
        keywords: ["add", "node", template.type, ...Object.values(template.config ?? {})]
          .filter((value): value is string => typeof value === "string"),
        when: () => actions.isHydrated,
        run: () => actions.addNode(template),
      }),
    ),
  ];
}
