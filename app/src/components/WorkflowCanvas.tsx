import {
  lazy,
  Suspense,
  useState,
  useCallback,
  useRef,
  useEffect,
  useContext,
  useMemo,
  type MutableRefObject,
} from "react";
import {
  ReactFlow,
  Controls,
  Background,
  BackgroundVariant,
  ConnectionLineType,
  SelectionMode,
  // Aliased: `molecules` exports a Panel of its own, and one of the two names
  // has to say which layer it belongs to.
  Panel as FlowPanel,
  useNodesState,
  useEdgesState,
  useNodesInitialized,
  addEdge,
  getNodesBounds,
  type Node,
  type Edge,
  type Connection,
  type NodeTypes,
  type EdgeTypes,
  type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";

import HTTPRequestNode from "./nodes/HTTPRequestNode";
import SseNode from "./nodes/SseNode";
import WebsocketNode from "./nodes/WebsocketNode";
import GrpcNode from "./nodes/GrpcNode";
import BrowserNode from "./nodes/BrowserNode";
import AssertionNode from "./nodes/AssertionNode";
import DelayNode from "./nodes/DelayNode";
import StartNode from "./nodes/StartNode";
import EndNode from "./nodes/EndNode";
import MergeNode from "./nodes/MergeNode";
import CallWorkflowNode from "./nodes/CallWorkflowNode";
import GroupNode from "./nodes/GroupNode";
import NoteNode from "./nodes/NoteNode";
import CustomEdge from "./CustomEdge";
import { withNodeBoundary } from "./atoms/flow/NodeBoundary";
import { EmptyCanvasHint } from "./atoms/EmptyCanvasHint";
import { CanvasTip } from "./atoms/CanvasTip";
import { RunMiniMap } from "./RunMiniMap";
import AddNodesPanel from "./AddNodesPanel";
import { PromptDialog } from "./molecules/PromptDialog";
import { ContextMenu } from "./molecules/ContextMenu";
import { RunFollowPill } from "./molecules/RunFollowPill";
import { AppContext } from "../contexts/AppContext";
import { useWorkflow } from "../contexts/WorkflowContext";
import { BrowserStepRepairContext } from "../contexts/BrowserStepRepairContext";
import { NodeOutputsProvider } from "../contexts/NodeOutputsContext";
import { isNeedsReviewConfig } from "../utils/browserStep";
import useExtractorRegistration from "../hooks/useExtractorRegistration";
import { toast } from "sonner";
import { CanvasToolbar } from "./organisms/CanvasToolbar";
import { useRunWaiting } from "../hooks/useRunWaiting";
import { LoadRunDialog } from "./organisms/LoadRunDialog";
import { MoveToProjectDialog } from "./organisms/MoveToProjectDialog";
import { WorkflowBrowserDialog } from "./organisms/WorkflowBrowserDialog";
import { CanvasNodeContextMenu } from "./organisms/CanvasNodeContextMenu";
import { StepEditToolbar } from "./molecules/StepEditToolbar";
import useTabStore from "../stores/TabStore";
import useSidebarStore from "../stores/SidebarStore";
import useVariableProvenanceStore from "../stores/VariableProvenanceStore";
import { computeProvenance } from "../utils/variableProvenance";
import useCanvasStore from "../stores/CanvasStore";
import useCanvasPrefsStore from "../stores/CanvasPrefsStore";
import useWorkspaceSwitcherStore from "../stores/WorkspaceSwitcherStore";
import { closeDetachedTab } from "../utils/closeDetachedTab";
import useNodePresetStore from "../stores/NodePresetStore";
import useAutoSave from "../hooks/useAutoSave";
import useCanvasHistory from "../hooks/useCanvasHistory";
import { useBrowserRecording } from "../hooks/useBrowserRecording";
import { useStepReplay } from "../hooks/useStepReplay";
import { firstNodeInChainOrder } from "../utils/stepReplay";
import { usePendingRun } from "../hooks/usePendingRun";
import { useTurnIntoExtract } from "../hooks/useTurnIntoExtract";
import { useMakeStepVariable } from "../hooks/useMakeStepVariable";
import { MakeStepVariableDialog } from "./organisms/MakeStepVariableDialog";
import type { CanvasHistoryEntry } from "../types/CanvasHistoryEntry";
import type { BrowserAdoption } from "../types/BrowserAdoption";
import useCanvasDrop, { createCanvasNode } from "../hooks/useCanvasDrop";
import { useAcyclicConnections } from "../hooks/useAcyclicConnections";
import { canStandOnLine, insertOnEdge, onlyLine } from "../utils/insertOnEdge";
import { InsertOnEdgeContext } from "../contexts/InsertOnEdgeContext";
import useWorkflowPolling from "../hooks/useWorkflowPolling";
import useWorkflowLiveUpdates, {
  workflowContentEquals,
} from "../hooks/useWorkflowLiveUpdates";
import useCanvasPendingEdits from "../hooks/useCanvasPendingEdits";
import {
  isHeldForAgent,
  keptWhileHeld,
  noteSkippedSave,
} from "../stores/AgentSwitchHold";
import useRunCamera from "../hooks/useRunCamera";
import useEdgeRoutes from "../hooks/useEdgeRoutes";
import { useMapView } from "../hooks/useMapView";
import { FrameActionsContext } from "../contexts/FrameActionsContext";
import { RealEdgesContext } from "../contexts/RealEdgesContext";
import { asChapterNodes, regroupCanvas } from "../utils/canvasChapters";
import { visibleMapNodes } from "../utils/mapView";
import { nodeBounds } from "../utils/nodeBounds";
import { autoChapterCount } from "@shared/layout/chapters";
import { ConfirmDialog } from "./molecules/ConfirmDialog";
import { CANVAS_LAYOUTS } from "../constants/CanvasLayouts";
import { EdgeRoutesContext } from "../contexts/EdgeRoutesContext";
import { useClipboardActions } from "../hooks/useClipboardActions";
import { useCanvasKeyboardShortcuts } from "../hooks/useCanvasKeyboardShortcuts";
import { shortcutLabel } from "../constants/keyboardShortcuts";
import { useCanvasTip } from "../hooks/useCanvasTip";
import { useSpacePan } from "../hooks/useSpacePan";
import {
  preserveCanvasRuntimeState,
  useHydration,
} from "../hooks/useHydration";
import { isLocalWorkflowRemoval } from "../utils/localWorkflowRemovals";
import { hasDuplicateConnection } from "../utils/canvasConnections";
import {
  minimapNodeColor,
  minimapNodeStroke,
} from "../utils/minimapPaint";
import {
  canApplyBackgroundRefresh,
  shouldActOnDetach,
  writeFollowsBaseRevision,
} from "../utils/canvasRefreshGuards";
import { canvasToWorkflow, graphToCanvas, workflowToCanvas } from "../adapters/workflowCanvas";
import { initialWorkflowGraph } from "@shared/graph/initial_workflow_graph";
import {
  groupSelection,
  isFrameNode,
  selectedFrameIds,
  selectedIds,
  ungroupFrames,
} from "../utils/canvasGroups";
import { WorkflowSchema } from "@shared/zod-schemas/WorkflowSchema";
import { useSwaggerRefresh } from "../hooks/useSwaggerRefresh";
import {
  CanvasCornerGutter,
  MiniMapSize,
  StatusBarClearance,
  wholeViewPadding,
} from "../constants/CanvasChrome";
import {
  describeThrownSaveError,
  readSaveFailure,
} from "../utils/workflowSaveFailure";
import { apiweave, IpcError } from "../utils/apiweaveClient";
import { restoreAfterSave } from "../utils/restoreAfterSave";
import { markTabCleanIfSaved } from "../utils/markTabCleanIfSaved";
import { toWorkflowListItem } from "../utils/toWorkflowListItem";
import { moveWorkflowToProject } from "../utils/moveWorkflowToProject";
import { trackSaveState } from "../utils/trackSaveState";
import { autoLayoutRootNodes } from "../utils/autoLayout";
import type { CanvasLayout } from "@shared/types/CanvasLayout";
import {
  OPENING_VIEW_PADDING,
  openingViewport,
} from "../utils/openingViewport";
import { canvasInteractionProps } from "../utils/canvasInteraction";
import { nearestInDirection } from "../utils/directionalFocus";
import type { FocusDirection } from "../types/FocusDirection";
import { isEditableNode } from "../utils/nodeNavigation";
import { useNodeEditorWalk } from "../hooks/useNodeEditorWalk";
import { asPresetNodeType } from "../utils/nodePresets";
import { grpcCallType, reconcileGrpcStreamEdges } from "../utils/grpcStreamEdges";
import { Circle, CirclePlus, Crosshair, Download, Globe, Variable } from "lucide-react";
import { LayoutMenu } from "./molecules/LayoutMenu";
import useCanvasSettingsStore from "../stores/CanvasSettingsStore";
import { useLayoutGlide } from "../hooks/useLayoutGlide";
import { useScopeContext } from "../hooks/useScopeContext";
import type { Workflow } from "@shared/types/Workflow";
import type { WorkflowBrowserSettings } from "@shared/types/WorkflowBrowserSettings";
import type { CanvasWorkflowState } from "../types/CanvasWorkflowState";
import type { WorkflowCanvasNodeData } from "../types/WorkflowCanvasNodeData";
import type { CanvasNode } from "../types/CanvasNode";
import type { DetailLevel } from "../types/DetailLevel";
import { detailLevel, farNameSize } from "../utils/farNames";
import type { CanvasEdge } from "../types/CanvasEdge";
import type { WorkflowCanvasEdgeData } from "../types/WorkflowCanvasEdgeData";
import type { WorkflowCanvasProps } from "../types/WorkflowCanvasProps";
import type { WorkflowJsonData } from "../types/WorkflowJsonData";
import { getLogger } from "../utils/logger";
import { snapTransform } from "../utils/runCamera";
import useEnvironmentStore, {
  getSelectedEnvironment,
} from "../stores/EnvironmentStore";
import { createCanvasCommandRegistry } from "../commands/registry";
import { tutorialLibraryHref } from "../constants/tutorials/curriculum";
import { resolveTutorialScope } from "../utils/tutorialScope";
import { useLocation, useNavigate } from "react-router";
import type { CanvasNodeTemplate } from "../types/CanvasNodeTemplate";
import type { CanvasNodeContextMenuState } from "../types/CanvasNodeContextMenuState";
import { buildNodeMenuItems } from "../utils/nodeMenuItems";
import { offers } from "../utils/offers";
import { appName } from "@shared/utils/appName";

// Everything that opens over the canvas is loaded when it opens. The node
// editor alone pulls in every node-type panel, and the JSON, import and
// version dialogs each carry their own editor or diff view; none of them
// belongs in the parse the canvas needs before its first frame.
const NodeModal = lazy(() => import("./NodeModal"));
const ImportToNodesPanel = lazy(() => import("./ImportToNodesPanel"));
const WorkflowJsonEditor = lazy(() => import("./WorkflowJsonEditor"));
const VersionHistoryDialog = lazy(() =>
  import("./organisms/VersionHistoryDialog").then((module) => ({
    default: module.VersionHistoryDialog,
  })),
);
const CommandPalette = lazy(() =>
  import("./organisms/CommandPalette").then((module) => ({
    default: module.CommandPalette,
  })),
);
const canvasLog = getLogger("WorkflowCanvas");

// Every kind goes through `withNodeBoundary`: a throw while one node renders
// must cost that one tile, not the canvas — see NodeBoundary. Registering a new
// kind here is what covers it.
const nodeTypes: NodeTypes = {
  // fallow-ignore-next-line code-duplication -- this is ReactFlow's declarative node-type registry: every entry must explicitly bind its renderer to its error boundary.
  "http-request": withNodeBoundary(
    HTTPRequestNode,
    "http-request",
  ) as NodeTypes[string],
  sse: withNodeBoundary(SseNode, "sse") as NodeTypes[string],
  websocket: withNodeBoundary(WebsocketNode, "websocket") as NodeTypes[string],
  grpc: withNodeBoundary(GrpcNode, "grpc") as NodeTypes[string],
  browser: withNodeBoundary(BrowserNode, "browser") as NodeTypes[string],
  assertion: withNodeBoundary(AssertionNode, "assertion") as NodeTypes[string],
  delay: withNodeBoundary(DelayNode, "delay") as NodeTypes[string],
  start: withNodeBoundary(StartNode, "start") as NodeTypes[string],
  end: withNodeBoundary(EndNode, "end") as NodeTypes[string],
  merge: withNodeBoundary(MergeNode, "merge") as NodeTypes[string],
  workflow: withNodeBoundary(CallWorkflowNode, "workflow") as NodeTypes[string],
  group: withNodeBoundary(GroupNode, "group") as NodeTypes[string],
  note: withNodeBoundary(NoteNode, "note") as NodeTypes[string],
};

const edgeTypes: EdgeTypes = {
  custom: CustomEdge as EdgeTypes[string],
};

// Module-scope on purpose: inline definitions create new refs every render and re-trigger ReactFlow layout work during pan/drag.
const reactFlowStyle = { width: "100%", height: "100%" };

const defaultEdgeOptions = { type: "custom" as const, animated: false };

// The connection being dragged is an intent, not a connection yet — dashed, in
// the "you can touch this" accent.
const connectionLineStyle = {
  stroke: "var(--aw-primary)",
  strokeWidth: 1.5,
  strokeDasharray: "4 4",
};

// Never closer than 1:1: a few steps filling the screen is no overview.
// A map's hidden steps sit at places that are never drawn, so they do not count.
const fitViewOptionsFor = (minimapVisible: boolean, isMap: boolean) => ({
  padding: wholeViewPadding(minimapVisible),
  minZoom: 0.02,
  maxZoom: 1,
  includeHiddenNodes: !isMap,
});

// MiniMap is itself a ReactFlow panel, so it takes the corner inset directly.
// Wrapping it in one nested the two and stacked their 15px default margins,
// which is how it ended up 27px off the edge instead of the 10px written here.
// Margin — not bottom/right — is what the panel classes actually position by.
// Only size and margin live here: the frame's fill, radius and shadow are the
// canvas float in index.css, which an inline background/border/radius would
// paint over.
const miniMapStyle = {
  width: MiniMapSize.width,
  height: MiniMapSize.height,
  margin: CanvasCornerGutter,
};

const controlsStyle = { margin: CanvasCornerGutter };

// Every modifier anyone might reach for, rather than Control alone: which key
// adds to a selection is muscle memory from another app, and there is no cost
// to honouring all three.
const multiSelectionKeyCode = ["Shift", "Meta", "Control"];
// The Mac delete key sends Backspace; see the "delete" keyboard shortcut.
const deleteKeyCode = ["Delete", "Backspace"];

// One step keeps a wider margin than the whole graph does, so what it connects to
// stays in view.
const focusViewOptions = {
  padding: 0.25,
  minZoom: 0.02,
  maxZoom: 1,
  includeHiddenNodes: true,
};

// WeakMap IDs track node-config identity by ref, so the provenance signature only changes on
// real config edits (add/remove extractor, new {{variables.X}} ref) — not drag.
const configRefMap = new WeakMap<object, number>();
let nextConfigRefId = 0;

const initialGraph = graphToCanvas(initialWorkflowGraph());

/**
 * ReactFlow answers "are all nodes measured" from its own store, which
 * `<ReactFlow>` provides to its children — so the canvas, which renders
 * `<ReactFlow>` and owns the viewport, cannot ask the question itself. This
 * renders nothing and forwards the answer. The opening view must wait for it:
 * bounds computed before nodes are measured are zero, and fitting zeros is how
 * the canvas opened at a meaningless transform.
 */
function NodesInitializedProbe({
  onChange,
}: {
  onChange: (initialized: boolean) => void;
}) {
  const initialized = useNodesInitialized();
  useEffect(() => onChange(initialized), [initialized, onChange]);
  return null;
}

const NOOP = () => {};

/** What leaving the Map for `layout` would remove, in words. */
function leavingMapText(nodes: readonly CanvasNode[], layout: CanvasLayout | null) {
  const chapterNodes = asChapterNodes(nodes);
  const removed = autoChapterCount(chapterNodes);
  const named = nodes.filter(isFrameNode).length - removed;
  const name = layout ? CANVAS_LAYOUTS[layout].name : "";
  const kept =
    named === 0 ? "" : `, and so do the ${named === 1 ? "chapter" : `${named} chapters`} you named`;
  return {
    title: `Remove ${removed === 1 ? "1 chapter" : `${removed} chapters`}?`,
    message: `${name} does not use the chapters ${appName()} made for the map, so they will disappear. Your steps stay${kept}.`,
    confirmLabel: layout === "line" ? "Switch to one line" : "Switch to rows",
  };
}

function WorkflowCanvas({
  workflowId,
  workflow,
  draft,
  showVariablesPanel = false,
  onShowVariablesPanel = NOOP,
  onOpenRunsPanel = NOOP,
}: WorkflowCanvasProps) {
  const context = useContext(AppContext);
  const { autoSaveEnabled } = context || {
    autoSaveEnabled: true,
  };
  const scope = useScopeContext();
  const location = useLocation();
  const navigate = useNavigate();

  const {
    variables: workflowVariables,
    availableVariables,
    browser: workflowBrowser,
    setBrowser: updateBrowser,
    registerExtractors,
    updateVariable,
    updateVariables,
    canvasLayout,
    setCanvasLayout,
    onVariablesDeletedRef,
  } = useWorkflow();
  const setProvenance = useVariableProvenanceStore((s) => s.setProvenance);

  const [nodes, setNodes, onNodesChange] =
    useNodesState<CanvasNode>(initialGraph.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<CanvasEdge>(initialGraph.edges);

  const nodesRef = useRef(nodes);
  const getNodeOutput = useCallback(
    (nodeId: string) =>
      nodesRef.current.find((candidate) => candidate.id === nodeId)?.data
        .executionResult,
    [],
  );
  const getNodeLabel = useCallback((nodeId: string) => {
    const node = nodesRef.current.find((candidate) => candidate.id === nodeId);
    const label = node?.data.label;
    return typeof label === "string" && label.trim() !== "" ? label : undefined;
  }, []);
  // What measures canvas distance reads these two: a framed node's `position`
  // is relative to its frame, and a map draws somewhere else entirely. Both are
  // filled in below, once the drawing is known.
  const flatNodesRef = useRef(nodes);
  const focusNodesRef = useRef(nodes);
  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);

  const edgesRef = useRef(edges);
  useEffect(() => {
    edgesRef.current = edges;
  }, [edges]);

  const onNodesChangeRef = useRef(onNodesChange);
  useEffect(() => {
    onNodesChangeRef.current = onNodesChange;
  }, [onNodesChange]);

  const onEdgesChangeRef = useRef(onEdgesChange);
  useEffect(() => {
    onEdgesChangeRef.current = onEdgesChange;
  }, [onEdgesChange]);

  const workflowVariablesRef = useRef(workflowVariables);
  const browserRef = useRef(workflowBrowser);
  useEffect(() => {
    workflowVariablesRef.current = workflowVariables;
    browserRef.current = workflowBrowser;
  }, [workflowVariables, workflowBrowser]);
  const setBrowser = useCallback(
    (next: WorkflowBrowserSettings) => {
      browserRef.current = next;
      updateBrowser(next);
    },
    [updateBrowser],
  );
  const adoptBrowser = useCallback(
    (recorded: WorkflowBrowserSettings): BrowserAdoption => {
      const current = browserRef.current;
      const merged: WorkflowBrowserSettings = { ...recorded, ...current };
      const added =
        merged.locale !== current.locale ||
        merged.timezoneId !== current.timezoneId;
      if (added) {
        browserRef.current = merged;
        updateBrowser(merged);
      }
      return { stored: merged, added };
    },
    [updateBrowser],
  );

  const reactFlowInstanceRef = useRef<ReactFlowInstance<
    CanvasNode,
    CanvasEdge
  > | null>(null) as MutableRefObject<ReactFlowInstance<
    CanvasNode,
    CanvasEdge
  > | null>;
  // Holds the latest saveWorkflow (defined below); the run hook awaits it to
  // flush pending edits before executing so it never runs a stale graph.
  const saveWorkflowRef = useRef<
    ((silent: boolean, overwrite?: boolean) => Promise<boolean>) | null
  >(null);
  const hydrationVersionRef = useRef(0);
  // Set while edits the user gave up wait for a branch switch to happen.
  const savesHeldRef = useRef(false);
  const onMissingRef = useRef<(workspaceId: string) => void>(() => undefined);

  // ── Canvas preferences ───────────────────────────────────────────────

  const canvasPrefs = useCanvasPrefsStore();
  const spacePan = useSpacePan();
  // Memoised on the store object, which only changes when a preference does:
  // `snapGrid` is an array, and a fresh one every render re-triggers ReactFlow
  // layout work during pan and drag for the reason `reactFlowStyle` is hoisted.
  const interaction = useMemo(
    () => canvasInteractionProps(canvasPrefs, spacePan),
    [canvasPrefs, spacePan],
  );
  // The camera lock, for the things that read it outside render: the run camera
  // and the double-click handler.
  const lockedRef = useRef(canvasPrefs.locked);
  lockedRef.current = canvasPrefs.locked;
  const isMap = canvasLayout === "map";
  const fitViewOptions = useMemo(
    () => fitViewOptionsFor(canvasPrefs.minimapVisible, isMap),
    [canvasPrefs.minimapVisible, isMap],
  );

  // ── Run camera ──────────────────────────────────────────────────────
  //
  // Declared up here, ahead of the run hook, because the run hook is what tells
  // it about the run. The instance ref above is the same object `onInit` fills
  // in, so the camera has a handle on ReactFlow long before the canvas mounts.

  const canvasRef = useRef<HTMLElement | null>(null);

  // The opening view waits on three facts that are all false on mount: the
  // ReactFlow instance exists, every node has been measured, and the container
  // has a real size. Applying it on any of the early renders is what made the
  // first frame a fit against the seed node or against zero bounds.
  const [hasFlowInstance, setHasFlowInstance] = useState(false);
  const [nodesInitialized, setNodesInitialized] = useState(false);
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 });

  const {
    camera: runCamera,
    isFollowing: isFollowingRun,
    isSuspended: isFollowSuspended,
    isCameraMoving,
    suspend: suspendFollow,
    resume: resumeFollow,
    onViewportInteraction,
  } = useRunCamera({
    instanceRef: reactFlowInstanceRef,
    nodesRef: flatNodesRef,
    edgesRef,
    containerRef: canvasRef,
    lockedRef,
    minimapVisible: canvasPrefs.minimapVisible,
  });

  // `lockedRef` only covers runs that *start* locked. A lock thrown mid-run has
  // to hand the camera back too, or the one thing that moves the viewport
  // without asking carries on doing it — `setViewport` never sees `panOnDrag`.
  useEffect(() => {
    if (canvasPrefs.locked) suspendFollow();
  }, [canvasPrefs.locked, isFollowingRun, suspendFollow]);

  // Manual-pan flag for minimap freeze (validation step 3). Camera already
  // freezes via `isCameraMoving`; user drag was still recomputing O(n) minimap
  // every d3 tick. Track between onMoveStart(null guard)/onMoveEnd.
  const [isUserPanning, setIsUserPanning] = useState(false);
  const handleMoveStart = useCallback(
    (event: MouseEvent | TouchEvent | null) => {
      if (event) setIsUserPanning(true);
      onViewportInteraction(event);
    },
    [onViewportInteraction],
  );
  // A hand-driven move leaves the transform on a fractional pixel, and
  // ReactFlow keeps it there — so one wheel-zoom makes every later drag blur,
  // for the reason documented on `snapTransform`. Snap once on release. Guarded
  // on `event` for the same reason `onMoveStart` is: a null event is the
  // camera's own write, which is already snapped, and a `setViewport` the camera
  // did not make reads to it as the user taking over.
  const handleMoveEnd = useCallback(
    (event: MouseEvent | TouchEvent | null) => {
      setIsUserPanning(false);
      if (!event) return;
      const instance = reactFlowInstanceRef.current;
      if (!instance) return;
      instance.setViewport(
        snapTransform(instance.getViewport(), window.devicePixelRatio),
      );
    },
    [reactFlowInstanceRef],
  );
  const {
    modalNode,
    steps: nodeEditorSteps,
    openNodeEditor,
    closeNodeEditor,
  } = useNodeEditorWalk(nodes, edges);
  const [showLoadDialog, setShowLoadDialog] = useState(false);
  const [showMoveToProject, setShowMoveToProject] = useState(false);
  const [showBrowserDialog, setShowBrowserDialog] = useState(false);
  const [showVersionHistory, setShowVersionHistory] = useState(false);
  const [showImportToNodes, setShowImportToNodes] = useState(false);
  const [showJsonEditor, setShowJsonEditor] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [nodeContextMenu, setNodeContextMenu] =
    useState<CanvasNodeContextMenuState | null>(null);
  // The node action menu is global state because both of its triggers (the
  // node's ⋯ button and its right-click) live inside BaseNode, which cannot
  // reach this canvas's graph. Every mounted canvas subscribes; the one that
  // owns the node renders it.
  const nodeMenu = useCanvasStore((state) => state.nodeMenu);
  const revealExpandedNodeId = useCanvasStore(
    (state) => state.revealExpandedNodeId,
  );
  const menuNodeExpanded = useCanvasStore(
    (state) =>
      state.nodeMenu !== null &&
      state.expandedNodeIds.has(state.nodeMenu.nodeId),
  );
  const closeNodeMenu = useCanvasStore((state) => state.closeNodeMenu);

  // ContextMenu closes on a document mousedown, but ReactFlow's d3 drag (nodes)
  // and zoom (pane) stop that event's propagation, so a press on the graph
  // never reaches the document. Catch it on the way down instead. Mousedown,
  // not pointerdown: the ⋯ button reads "was my menu open" in its own
  // mousedown, which must run in the same dispatch, before a re-render.
  const closeNodeMenuOnCanvasPress = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      // The menu is portalled to <body> but still bubbles through this element
      // in React's tree; a press on its own items must not close it.
      // `globalThis.Node`: this file's `Node` is ReactFlow's, not the DOM's.
      const target = event.target;
      if (!(target instanceof globalThis.Node)) return;
      if (!event.currentTarget.contains(target)) return;
      if (useCanvasStore.getState().nodeMenu === null) return;
      useCanvasStore.getState().closeNodeMenu();
    },
    [],
  );

  // Menu and expansion are UI-only and global; leaving them behind would open
  // the next workflow with this one's menu or expanded rows.
  useEffect(() => {
    return () => {
      useCanvasStore.getState().resetCanvasNodeUi();
    };
  }, []);

  // The node a pending "Save as preset" action is naming, held here (not in
  // CanvasStore) because only the canvas can resolve a nodeId to its live
  // type + config.
  const [presetSource, setPresetSource] =
    useState<Node<WorkflowCanvasNodeData> | null>(null);
  const environments = useEnvironmentStore((s) => s.environments);
  const selectedEnvMap = useEnvironmentStore(
    (s) => s.selectedEnvironmentByWorkflow,
  );
  const selectedEnvironment = useMemo<string | null>(
    () =>
      getSelectedEnvironment(
        workflowId ?? "",
        workflow?.selectedEnvironmentId ?? undefined,
      ),
    [workflowId, workflow?.selectedEnvironmentId, selectedEnvMap],
  );
  // The environment a save sends, read when it resolves. Re-resolving it from
  // the store there can disagree with this memo (the global default is read
  // from the page's memory, and the memo does not follow the environment list), and
  // a disagreement would keep the tab dirty after every save.
  const selectedEnvironmentRef = useRef(selectedEnvironment);
  selectedEnvironmentRef.current = selectedEnvironment;
  const canvasLayoutRef = useRef(canvasLayout);
  canvasLayoutRef.current = canvasLayout;
  // Refresh only means something when the environment the workflow is using
  // names an OpenAPI/Swagger document; without one the request would fail.
  const hasOpenApiSource = useMemo(
    () =>
      Boolean(
        environments
          .find((env) => env.environmentId === selectedEnvironment)
          ?.swaggerDocUrl?.trim(),
      ),
    [environments, selectedEnvironment],
  );

  // Publish the resolved environment back into the store, so anything that
  // cannot see the workflow row — a node's `{{env.…}}` autocomplete, for one —
  // resolves the same environment this toolbar shows. Only when nothing is
  // recorded yet: `null` there means the user explicitly chose no environment.
  useEffect(() => {
    if (!workflowId || selectedEnvironment === null) return;
    if (selectedEnvMap[workflowId] !== undefined) return;
    useEnvironmentStore.getState().setSelectedEnv(workflowId, selectedEnvironment);
  }, [workflowId, selectedEnvironment, selectedEnvMap]);

  // ── Hooks ──────────────────────────────────────────────────────────

  const isEditorOverlayOpen =
    !!modalNode ||
    showJsonEditor ||
    showImportToNodes ||
    isCommandPaletteOpen;

  const { selectedNodeRef, newDuplicateNodeRef } = useClipboardActions({
    nodes,
    edges,
    setNodes,
    setEdges,
    isEditorOverlayOpen,
  });

  // A draft is what this canvas held, unsaved, when the user switched away
  // from the tab; it wins over the saved workflow until a save clears it.
  const {
    isHydrated,
    hydrationVersion,
    hydratedBaselineRef,
    setHydratedBaseline,
    canvasMatchesBaseline,
    noteSavedWorkflow,
  } = useHydration({
    workflow: draft ?? workflow,
    nodes,
    edges,
    setNodes,
    setEdges,
  });

  const { isSwaggerRefreshing, handleManualSwaggerRefresh } = useSwaggerRefresh(
    {
      workflowId,
      selectedEnvironment,
      environments,
      setNodes,
    },
  );

  // Set below, where selecting and framing a step lives.
  const showStepRef = useRef<(nodeId: string) => void>(NOOP);

  const {
    isRunning,
    currentRunId,
    currentIteration,
    runWorkflow,
    runWorkflowWithData,
    runWorkflowLoad,
    cancelRun,
    runFromNode,
    rerunFailed,
    resumeOptions,
    resumeSourceRunId,
    isResumeLoading,
    loadHistoricalRun,
    hasCheckedInProgressRun,
  } = useWorkflowPolling({
    workspaceId: scope.workspaceId,
    workflowId,
    workflowName: workflow?.name,
    browser: workflowBrowser,
    nodes,
    edges,
    setNodes,
    setEdges,
    selectedEnvironment,
    showStepRef,
    saveWorkflowRef,
    camera: runCamera,
  });
  const waitingFor = useRunWaiting(scope.workspaceId ?? null, isRunning ? currentRunId : null);

  // ── Extractors effect ───────────────────────────────────────────────

  useExtractorRegistration(nodes, registerExtractors);

  // ── Variable provenance (feature 5.2) ───────────────────────────────
  // Rebuild the producer/consumer map whenever a node config actually changes
  // (not on position-only drag frames). View panels read it from the store.
  const provenanceSig = useMemo(() => {
    const parts: string[] = [];
    for (const node of nodes) {
      const cfg = node.data?.config;
      if (cfg !== null && typeof cfg === "object" && !Array.isArray(cfg)) {
        let id = configRefMap.get(cfg as object);
        if (id === undefined) {
          id = nextConfigRefId++;
          configRefMap.set(cfg as object, id);
        }
        parts.push(
          `${node.id}:${id}:${JSON.stringify(node.data?.label ?? null)}`,
        );
      } else {
        parts.push(`${node.id}:0:${JSON.stringify(node.data?.label ?? null)}`);
      }
    }
    return parts.join("|");
  }, [nodes]);

  useEffect(() => {
    setProvenance(computeProvenance(nodesRef.current));
  }, [provenanceSig, setProvenance]);

  // ── Variables deletion effect ───────────────────────────────────────

  useEffect(() => {
    onVariablesDeletedRef.current = (deletedVars: string[]) => {
      if (!deletedVars || deletedVars.length === 0) return;
      setNodes((currentNodes) =>
        currentNodes.map((node) => {
          if (
            (node.type === "http-request" || node.type === "sse" || node.type === "grpc") &&
            node.data?.config?.extractors
          ) {
            const updatedExtractors = {
              ...node.data.config.extractors,
            } as Record<string, unknown>;
            let modified = false;
            deletedVars.forEach((varName) => {
              if (varName in updatedExtractors) {
                delete updatedExtractors[varName];
                modified = true;
              }
            });
            if (modified) {
              return {
                ...node,
                data: {
                  ...node.data,
                  config: {
                    ...node.data.config,
                    extractors: updatedExtractors,
                  },
                },
              };
            }
          }
          return node;
        }),
      );
    };
    return () => {
      onVariablesDeletedRef.current = null;
    };
  }, [setNodes, onVariablesDeletedRef]);

  // ── Workflow reload from server ─────────────────────────────────────

  /**
   * Put a server-authoritative workflow on the canvas.
   *
   * Nodes keep their per-node runtime state (run status, results) across the
   * swap — the graph came back from the server, but what the last run did to it
   * did not. The tab's own copy is refreshed with it, so anything reading the
   * workflow from there sees the same revision the canvas is showing.
   */
  const showWorkflow = useCallback(
    (canvasState: CanvasWorkflowState, source: Workflow) => {
      hydrationVersionRef.current += 1;
      setNodes((previousNodes) =>
        preserveCanvasRuntimeState(canvasState.nodes, previousNodes),
      );
      setEdges(canvasState.edges);
      updateVariables(canvasState.variables);
      setBrowser(canvasState.browser);
      setCanvasLayout(canvasState.canvasLayout);
      if (workflowId) {
        useTabStore.getState().replaceTabWorkflow(workflowId, source);
        // The canvas now shows exactly what the server has, so any lingering
        // unsaved-changes flag is a lie about this graph.
        useTabStore.getState().markClean(workflowId);
        // Patch the sidebar row in place: a full refresh per applied snapshot
        // reset its pagination and replaced the visible list on every update.
        useSidebarStore.getState().applyWorkflowChange(source);
      }
      setHydratedBaseline({
        nodeCount: canvasState.nodes.length,
        edgeCount: canvasState.edges.length,
      });
    },
    [
      workflowId,
      setNodes,
      setEdges,
      updateVariables,
      setBrowser,
      setCanvasLayout,
      setHydratedBaseline,
    ],
  );

  const reloadWorkflowFromServer = useCallback(
    async (options?: { readonly onlyIfPristine?: boolean }) => {
      if (!workflowId || !scope.workspaceId) return;
      const hydrationAtRequest = hydrationVersionRef.current;

      try {
        const reloadedWorkflow = WorkflowSchema.parse(
          await apiweave.workflows.get(scope.workspaceId, workflowId),
        );
        if (options?.onlyIfPristine) {
          const tab = useTabStore
            .getState()
            .tabs.find((t) => t.id === workflowId);
          if (
            !canApplyBackgroundRefresh({
              hydrationVersionAtRequest: hydrationAtRequest,
              hydrationVersionNow: hydrationVersionRef.current,
              tabIsDirty: tab?.isDirty === true,
              tabRevision: tab?.workflow?.rev,
              fetchedRevision: reloadedWorkflow.rev,
            })
          ) {
            return;
          }
        }
        showWorkflow(workflowToCanvas(reloadedWorkflow), reloadedWorkflow);
      } catch (err) {
        if (err instanceof IpcError && err.code === "not_found") {
          onMissingRef.current(scope.workspaceId);
          return;
        }
        canvasLog.error("Error reloading workflow:", err);
      }
    },
    [workflowId, scope.workspaceId, showWorkflow],
  );

  useEffect(() => {
    if (!workflowId) return;

    return useCanvasStore
      .getState()
      .registerWorkflowReloadHandler(workflowId, () => {
        void reloadWorkflowFromServer();
      });
  }, [reloadWorkflowFromServer, workflowId]);

  // A Runs-tab row, a Call workflow node or the project page asked to see a
  // run. The request usually predates this canvas's mount, so it is read from
  // the store; loading waits for hydration, and a live run keeps the canvas
  // while the Runs tab releases the request after opening its run view.
  usePendingRun({
    workflowId,
    isHydrated,
    hasCheckedInProgressRun,
    onOpenRunsPanel,
    loadHistoricalRun,
  });

  // The Runs tab reads this to know which run this canvas is showing, and the
  // panel follows it to a new live run or the next data-driven iteration.
  useEffect(() => {
    if (!workflowId) return;
    useCanvasStore.getState().setShownRun(workflowId, currentRunId);
  }, [workflowId, currentRunId]);

  // A tab that unmounts is showing no run; leaving its id behind would badge a
  // row "On canvas" on the next mount before anything was loaded.
  useEffect(() => {
    if (!workflowId) return;
    return () => {
      useCanvasStore.getState().setShownRun(workflowId, null);
    };
  }, [workflowId]);

  // "Rerun failed branches" in the Runs tab goes through the canvas's own
  // rerun path (save, input check, clear, adopt), which only the canvas owns.
  const pendingRerunFailed = useCanvasStore(
    (state) => state.pendingRerunFailed,
  );
  useEffect(() => {
    if (!workflowId || pendingRerunFailed?.workflowId !== workflowId) return;
    // The rerun saves first; before hydration that would save the empty graph.
    if (!isHydrated) return;
    const { runId, openRerun } = pendingRerunFailed;
    useCanvasStore.getState().clearPendingRerunFailed();
    // The run view's own button opens the rerun it starts, by id, so no other
    // run can be mistaken for it; a refused rerun opens nothing.
    void rerunFailed(runId).then((rerunId) => {
      if (openRerun && rerunId !== null) {
        useCanvasStore.getState().openWorkflowRun(workflowId, rerunId);
      }
    });
  }, [isHydrated, pendingRerunFailed, rerunFailed, workflowId]);

  const handleWorkflowDetached = useCallback(() => {
    if (!workflowId) return;
    if (
      !shouldActOnDetach({
        initiatedLocally: isLocalWorkflowRemoval(workflowId),
        tabIsOpen: useTabStore.getState().tabs.some((t) => t.id === workflowId),
      })
    ) {
      return;
    }
    if (keptWhileHeld(scope.workspaceId ?? "", workflowId)) return;
    closeDetachedTab(workflowId);
  }, [scope.workspaceId, workflowId]);

  // A reload found no such workflow: a tab left in the background missed the
  // notice (a branch switch, a delete elsewhere). Unsaved work is never thrown
  // away for it; switching back to its branch lets it be saved.
  onMissingRef.current = (workspaceId: string) => {
    const tab = useTabStore.getState().tabs.find((t) => t.id === workflowId);
    if (tab?.workspaceId !== workspaceId) return;
    if (tab.draft || tab.isDirty) {
      toast.warning(
        "This workflow is not on the branch that is open now. Your unsaved changes are still in this tab.",
      );
      return;
    }
    handleWorkflowDetached();
  };

  useWorkflowLiveUpdates({
    workspaceId: scope.workspaceId,
    workflowId,
    workflow,
    nodes,
    edges,
    variables: workflowVariables,
    browser: workflowBrowser,
    canvasLayout,
    onWorkflow: (incoming) => {
      noteSavedWorkflow(incoming);
      showWorkflow(workflowToCanvas(incoming), incoming);
    },
    onDetached: handleWorkflowDetached,
  });

  // Tabs other than the active one mount no canvas, so their snapshots sit
  // frozen while they are in the background and live updates only reach the
  // open one. One authoritative fetch when the canvas mounts bounds how stale
  // a tab can be when the user comes back to it — but it must not overwrite
  // what the user does in the meantime, hence `onlyIfPristine`. A read no newer
  // than the revision the tab already holds is dropped, not applied.
  const mountedRef = useRef(false);
  useEffect(() => {
    if (mountedRef.current) return;
    mountedRef.current = true;
    void reloadWorkflowFromServer({ onlyIfPristine: true });
  }, [reloadWorkflowFromServer]);

  // "Save as preset" reaches the canvas as a CanvasStore pending action (the
  // same channel duplicate/copy use, since a node component can't see the
  // graph). The canvas resolves the id to a live node and opens the name prompt;
  // the IPC write happens on submit.
  useEffect(() => {
    return useCanvasStore.getState().registerPendingActionHandler((action) => {
      if (action.type !== "save-preset" || !action.nodeId) return;
      const node = nodesRef.current.find((n) => n.id === action.nodeId);
      if (!node || asPresetNodeType(node.type) === null) {
        toast.error("This node type can't be saved as a preset");
        return;
      }
      setPresetSource(node);
    });
  }, []);

  // "Run from here" — a node's action menu or its right-click menu — reaches the
  // canvas the same way. Only the canvas holding that node answers it.
  const runFromNodeRef = useRef(runFromNode);
  runFromNodeRef.current = runFromNode;
  useEffect(() => {
    return useCanvasStore.getState().registerPendingActionHandler((action) => {
      if (action.type !== "run-from" || !action.nodeId) return;
      if (!nodesRef.current.some((n) => n.id === action.nodeId)) return;
      runFromNodeRef.current(action.nodeId);
    });
  }, []);

  const handleSavePreset = useCallback(
    (name: string) => {
      const node = presetSource;
      const nodeType = asPresetNodeType(node?.type);
      setPresetSource(null);
      if (!node || nodeType === null) return;
      if (!scope.workspaceId) {
        toast.error("No workspace selected");
        return;
      }
      void useNodePresetStore
        .getState()
        .savePreset({
          workspaceId: scope.workspaceId,
          name,
          nodeType,
          config: (node.data.config as Record<string, unknown>) ?? {},
        })
        .then(() => toast.success(`Saved preset "${name}"`))
        .catch((err: unknown) =>
          toast.error(
            err instanceof Error
              ? `Could not save preset: ${err.message}`
              : "Could not save preset",
          ),
        );
    },
    [presetSource, scope.workspaceId],
  );

  // ── Node change handlers ────────────────────────────────────────────

  const handleNodesChange = useCallback(
    (changes: Parameters<typeof onNodesChange>[0]) => {
      // Deleting a frame must free its members, not take them with it. Rebasing
      // them to absolute space here — before ReactFlow applies the removal —
      // is what keeps every node exactly where it looked.
      const removedFrames = new Set(
        changes
          .filter((change) => change.type === "remove")
          .map((change) => nodesRef.current.find((n) => n.id === change.id))
          .filter((node): node is CanvasNode => node !== undefined)
          .filter(isFrameNode)
          .map((node) => node.id),
      );
      if (removedFrames.size > 0) {
        setNodes((nds) => ungroupFrames(nds, removedFrames));
      }

      const filteredChanges = changes.filter((change) => {
        if (
          change.type === "select" &&
          newDuplicateNodeRef.current === change.id
        ) {
          return false;
        }
        return true;
      });
      onNodesChangeRef.current(filteredChanges);
    },
    [setNodes],
  );

  const handleEdgesChange = useCallback(
    (changes: Parameters<typeof onEdgesChange>[0]) => {
      onEdgesChangeRef.current(changes);
    },
    [],
  );

  const startGlide = useLayoutGlide(canvasRef);
  const mapView = useMapView({
    workflowId: workflowId ?? "",
    isMap,
    nodes,
    edges,
    nodesRef,
    onNodesChange: handleNodesChange,
    onEdgesChange: handleEdgesChange,
    setNodes,
    setEdges,
    instanceRef: reactFlowInstanceRef,
    rootRef: canvasRef,
    selectedNodeRef,
    glide: startGlide,
  });
  const { reveal, toggle, closeAll, placeNode, dropNode } = mapView;
  flatNodesRef.current = mapView.cameraNodes;
  focusNodesRef.current = mapView.focusNodes;
  const edgeRoutes = useEdgeRoutes(mapView.onScreen, mapView.edges);

  const editFrame = useCallback(
    (frameId: string, patch: { readonly label?: string; readonly color?: string }) => {
      setNodes((current) =>
        current.map((node) => {
          if (node.id !== frameId) return node;
          // Renamed or retinted, a found chapter is the user's own.
          const config = { ...node.data.config };
          delete config.auto;
          if (patch.color !== undefined) config.color = patch.color;
          const label = patch.label ?? node.data.label;
          return { ...node, data: { ...node.data, label: label ?? null, config } };
        }),
      );
    },
    [setNodes],
  );

  const onNodeClick = useCallback(
    (_event: React.MouseEvent, node: Node<WorkflowCanvasNodeData>) => {
      // The real node: the one clicked may be drawn somewhere else.
      selectedNodeRef.current = nodesRef.current.find((item) => item.id === node.id) ?? null;
      // Choosing a node to look at mid-run is a choice about where to look, so
      // the camera stops moving until it is asked back.
      suspendFollow();
    },
    [suspendFollow],
  );

  const onPaneClick = useCallback(() => {
    selectedNodeRef.current = null;
    setNodeContextMenu(null);
  }, []);

  const onPaneContextMenu = useCallback(
    (event: MouseEvent | React.MouseEvent) => {
      event.preventDefault();
      // The pane menu and a node's menu are alternatives, never both.
      useCanvasStore.getState().closeNodeMenu();
      if (lockedRef.current) return;
      const instance = reactFlowInstanceRef.current;
      if (!instance) return;
      setNodeContextMenu({
        x: event.clientX,
        y: event.clientY,
        position: instance.screenToFlowPosition({
          x: event.clientX,
          y: event.clientY,
        }),
      });
    },
    [],
  );

  const openLineMenu = useCallback((edgeId: string, key: DOMRect) => {
    useCanvasStore.getState().closeNodeMenu();
    const x = key.left;
    const y = key.bottom + 4;
    const position = reactFlowInstanceRef.current?.screenToFlowPosition({ x, y });
    if (position) setNodeContextMenu({ x, y, above: key.top - 4, position, edgeId });
  }, []);

  const onNodeDragStart = useCallback(
    (_: MouseEvent | TouchEvent, node: CanvasNode) => {
      // isDraggingNodeRef removed — auto-save skips during drag via isSwaggerRefreshing guard
      // Dragging a node under a moving camera is unusable; the camera yields.
      suspendFollow();
      // A constrained child cannot ever cross its frame boundary, so temporarily
      // lift the constraint. Drag stop immediately reparents it or restores it.
      if (node.parentId !== undefined) {
        setNodes((current) =>
          current.map((item) => {
            if (item.id !== node.id || item.extent === undefined) return item;
            const dragged = { ...item };
            delete dragged.extent;
            return dragged;
          }),
        );
      }
    },
    [setNodes, suspendFollow],
  );

  const onNodeDragStop = useCallback(
    (_: MouseEvent | TouchEvent, node: CanvasNode) => {
      setNodes((current) => dropNode(current, node));
    },
    [dropNode, setNodes],
  );

  const openEditableNode = useCallback(
    (nodeId: string) => {
      const real = nodesRef.current.find((item) => item.id === nodeId);
      if (!real || !isEditableNode(real)) return false;
      openNodeEditor(real);
      return true;
    },
    [openNodeEditor],
  );

  const onNodeDoubleClick = useCallback(
    (event: React.MouseEvent, node: Node<WorkflowCanvasNodeData>) => {
      const target = event.target as HTMLElement | null;
      if (
        target?.closest(
          'input, textarea, select, [contenteditable="true"], [contenteditable=""]',
        )
      ) {
        return;
      }
      // Frames and notes are canvas objects: a double-click renames them in
      // place (see `GroupNode`/`NoteNode`), it does not open a step editor.
      // The editor writes its node back whole, so it must be given the real one.
      openEditableNode(node.id);
    },
    [openEditableNode],
  );

  // Enter on a focused node wrapper opens the same editor as double-click.
  // Space is left to ReactFlow, which selects the focused node with it.
  const onNodeKeyDownCapture = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key !== "Enter") return;
      const target = event.target;
      if (!(target instanceof HTMLElement) || !target.classList.contains("react-flow__node")) return;
      const nodeId = target.dataset.id;
      if (nodeId === undefined) return;
      if (!openEditableNode(nodeId)) return;
      event.preventDefault();
      event.stopPropagation();
    },
    [openEditableNode],
  );

  /**
   * Double-click the empty pane to frame the whole graph. The gesture is free
   * because `zoomOnDoubleClick` is off — and on a *node* it already opens the
   * editor (or renames a frame/note), which is a better use of it than framing
   * that one node.
   *
   * Through `suspendFollow` like the zoom controls: a mid-run double-click
   * would otherwise fight the camera and snap straight back.
   */
  const onPaneDoubleClick = useCallback(
    (event: React.MouseEvent) => {
      const target = event.target as Element | null;
      if (!target?.classList?.contains("react-flow__pane")) return;
      if (lockedRef.current) return;
      suspendFollow();
      reactFlowInstanceRef.current?.fitView(fitViewOptions);
    },
    [fitViewOptions, suspendFollow],
  );

  /**
   * Ctrl+Shift+arrow moves the selection to the nearest node that way — the
   * canvas's only keyboard access, so it also has to be able to get *into* the
   * graph from nothing selected. See `nearestInDirection` for the scoring.
   */
  const selectAndFrame = useCallback(
    (targetId: string) => {
      // First, so the step is not deselected again as a folded one. When the
      // chapter had to open, the view moves once the step is drawn.
      const opening = reveal(targetId);
      selectedNodeRef.current =
        nodesRef.current.find((n) => n.id === targetId) ?? null;
      setNodes((nds) =>
        nds.map((n) =>
          n.selected === (n.id === targetId)
            ? n
            : { ...n, selected: n.id === targetId },
        ),
      );
      // The camera has to come along: `onlyRenderVisibleElements` means the
      // node focus just moved to is very likely not even mounted.
      suspendFollow();
      if (opening) return;
      reactFlowInstanceRef.current?.fitView({
        ...focusViewOptions,
        nodes: [{ id: targetId }],
      });
    },
    [reveal, setNodes, suspendFollow],
  );
  showStepRef.current = selectAndFrame;

  // A step opened by its arrow may have grown past the viewport; bring it
  // back with Show's framing only when part of it is clipped. Measuring waits
  // one frame so ReactFlow has re-measured the taller node.
  useEffect(() => {
    if (revealExpandedNodeId === null) return;
    const frame = requestAnimationFrame(() => {
      useCanvasStore.getState().setRevealExpandedNode(null);
      const node = document.querySelector<HTMLElement>(
        `.react-flow__node[data-id="${revealExpandedNodeId}"]`,
      );
      const canvas = canvasRef.current;
      if (!node || !canvas) return;
      const rect = node.getBoundingClientRect();
      const view = canvas.getBoundingClientRect();
      const clipped =
        rect.left < view.left ||
        rect.right > view.right ||
        rect.top < view.top ||
        rect.bottom > view.bottom;
      if (clipped) showStepRef.current(revealExpandedNodeId);
    });
    return () => cancelAnimationFrame(frame);
  }, [revealExpandedNodeId]);

  const frameActions = useMemo(
    () => ({
      toggle,
      revealStep: selectAndFrame,
      edit: editFrame,
      ungroup: (frameId: string) => setNodes((current) => ungroupFrames(current, new Set([frameId]))),
    }),
    [toggle, selectAndFrame, editFrame, setNodes],
  );

  const focusDirection = useCallback(
    (direction: FocusDirection) => {
      const targetId = nearestInDirection(
        focusNodesRef.current,
        selectedNodeRef.current?.id ?? null,
        direction,
      );
      if (targetId !== null) selectAndFrame(targetId);
    },
    [selectAndFrame],
  );

  // ── Opening view ─────────────────────────────────────────────────────
  //
  // Fit-view answers "show me everything", which on a long left-to-right chain
  // means "from 5% away": every node a few pixels of dotted line. The canvas
  // opens the way a reader would — at a readable zoom, at the start of the
  // graph — and computes that once per mount, never again. The controls'
  // fit-view button and the pane double-click keep the deliberate overview.

  const didApplyOpeningViewRef = useRef(false);
  // The canvas's contents stay invisible until the opening view is on them.
  // The canvas mounts inside an Allotment pane, which has no width until
  // Allotment's own ResizeObserver lays it out — after the first commit. The
  // pane is painted at full size that same frame, but this canvas only hears
  // about it from its own observer a frame later, so that first frame showed
  // the graph at ReactFlow's default transform and the toolbar collapsed to its
  // narrowest tier against a zero-width track.
  const [isOpeningViewApplied, setIsOpeningViewApplied] = useState(false);

  useEffect(() => {
    const element = canvasRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      setCanvasSize((previous) =>
        previous.width === width && previous.height === height
          ? previous
          : { width, height },
      );
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (didApplyOpeningViewRef.current) return;
    if (!workflowId || !isHydrated || !hasFlowInstance) return;
    if (canvasSize.width <= 0 || canvasSize.height <= 0) return;
    const instance = reactFlowInstanceRef.current;
    if (!instance) return;

    // The instance's nodes are the measured ones: ReactFlow writes their
    // dimensions into its own store, so reading our state here could run a
    // render behind and produce zero bounds.
    const graphNodes = instance.getNodes();
    // ReactFlow never reports an empty graph as initialised, and an empty graph
    // has nothing to measure — waiting for it would leave the canvas hidden.
    const isEmpty = graphNodes.length === 0;
    if (!isEmpty && !nodesInitialized) return;

    // A tab the user has already looked at wins over any computed view.
    let view = useTabStore
      .getState()
      .tabs.find((tab) => tab.id === workflowId)?.viewport;

    if (!view) {
      const bounds =
        canvasLayoutRef.current === "map"
          ? nodeBounds(visibleMapNodes(graphNodes))
          : getNodesBounds(graphNodes);
      // Zero bounds on a real graph are not a graph to frame — wait for
      // measurement. On an empty one they give the identity viewport.
      if (!isEmpty && (bounds.width <= 0 || bounds.height <= 0)) return;
      view = openingViewport({
        bounds,
        container: canvasSize,
        padding: OPENING_VIEW_PADDING,
        canvasLayout: canvasLayoutRef.current,
        minimapVisible: canvasPrefs.minimapVisible,
      });
    }

    didApplyOpeningViewRef.current = true;
    // Synchronous with no duration (d3 applies the transform on the selection
    // directly), so the reveal below renders with the view already in place.
    void instance.setViewport(snapTransform(view, window.devicePixelRatio));
    setIsOpeningViewApplied(true);
  }, [canvasPrefs.minimapVisible, canvasSize, hasFlowInstance, isHydrated, nodesInitialized, workflowId]);

  // Recorded on the way out, not on every move: a drag fires `onMove` per
  // frame, and the tab row is shared by every view that reads it.
  useEffect(() => {
    return () => {
      if (!workflowId || !didApplyOpeningViewRef.current) return;
      const instance = reactFlowInstanceRef.current;
      if (!instance) return;
      useTabStore.getState().setTabViewport(workflowId, instance.getViewport());
    };
  }, [workflowId]);

  // A palette search result asked for a node of this workflow. Like
  // `pendingRun`, the request usually predates this canvas's mount, so it
  // is read from the store once the graph is hydrated — and framed, so it has
  // to wait for measurement like the opening view does.
  const pendingFocus = useCanvasStore((state) => state.pendingFocus);
  useEffect(() => {
    if (
      !isHydrated ||
      !nodesInitialized ||
      !workflowId ||
      pendingFocus?.workflowId !== workflowId
    ) {
      return;
    }
    useCanvasStore.getState().clearPendingFocus();
    if (nodesRef.current.some((n) => n.id === pendingFocus.nodeId)) {
      selectAndFrame(pendingFocus.nodeId);
    } else {
      toast.info("That node is no longer in this workflow.");
    }
  }, [isHydrated, nodesInitialized, pendingFocus, selectAndFrame, workflowId]);

  /**
   * Frame the current selection.
   *
   * Explicit, never hit-tested: the frame is the selection's bounding box plus
   * padding, so nothing here has to guess what the user dropped onto what.
   * Refusals come back as text because every one of them is a fact the user
   * needs ("those nodes are already in a frame"), not a silent no-op.
   */
  const groupSelected = useCallback(() => {
    const current = nodesRef.current;
    const outcome = groupSelection(current, selectedIds(current), {
      frameId: `group-${Date.now()}`,
      gridSize: useCanvasPrefsStore.getState().gridSize,
    });
    if (!outcome.ok) {
      toast.info(outcome.reason);
      return;
    }
    setNodes(outcome.nodes);
  }, [setNodes]);

  const ungroupSelected = useCallback(() => {
    const current = nodesRef.current;
    const frames = selectedFrameIds(current, selectedIds(current));
    if (frames.size === 0) {
      toast.info("Select a frame, or a node inside one, to ungroup");
      return;
    }
    setNodes(ungroupFrames(current, frames));
  }, [setNodes]);

  const editSelectedNode = useCallback(() => {
    const node =
      selectedNodeRef.current ?? nodesRef.current.find((item) => item.selected);
    if (!node || !isEditableNode(node)) {
      toast.info("Select an editable node to edit it");
      return;
    }
    openNodeEditor(node);
  }, [openNodeEditor]);

  const showInAnswer = useCallback(
    (nodeId: string) => {
      const node = nodesRef.current.find((item) => item.id === nodeId);
      if (node) openNodeEditor(node);
    },
    [openNodeEditor],
  );

  /** After a walk, the canvas shows where it ended rather than where it began. */
  const handleNodeEditorClose = useCallback(() => {
    const originId = modalNode?.id ?? null;
    const endedOn = closeNodeEditor();
    const targetId = endedOn ?? originId;
    if (endedOn !== null) selectAndFrame(endedOn);
    if (targetId !== null) {
      requestAnimationFrame(() => {
        document
          .querySelector<HTMLElement>(`.react-flow__node[data-id="${targetId}"]`)
          ?.focus();
      });
    }
  }, [closeNodeEditor, modalNode, selectAndFrame]);

  /**
   * ReactFlow's own delete pass adds every child of a deleted parent
   * (`getElementsToRemove`). For a frame that is the wrong reading of the
   * gesture — deleting the frame around some nodes should leave the nodes.
   */
  const handleBeforeDelete = useCallback(
    async ({
      nodes: doomed,
      edges: doomedEdges,
    }: {
      nodes: CanvasNode[];
      edges: CanvasEdge[];
    }) => {
      const frames = new Set(doomed.filter(isFrameNode).map((node) => node.id));
      if (frames.size === 0) return true;
      const explicit = new Set(doomed.map((node) => node.id));
      return {
        nodes: doomed.filter(
          (node) =>
            node.parentId === undefined ||
            !frames.has(node.parentId) ||
            // A member the user selected alongside the frame really was asked
            // for; only the ones ReactFlow added on its own are spared.
            (explicit.has(node.id) && node.selected === true),
        ),
        edges: doomedEdges,
      };
    },
    [],
  );

  /**
   * Keep frame labels and step names readable when the graph is zoomed out.
   *
   * CSS variables and one attribute on the canvas root, written per move frame —
   * the pills counter-scale and the steps change detail in CSS. A React
   * subscription to the zoom would re-render every node instead, which is the
   * mistake `index.css` already documents this canvas paying for once.
   * `onMove` also fires for `setViewport` and `fitView`, the opening view
   * included.
   */
  const handleMove = useCallback(() => {
    const element = canvasRef.current;
    const zoom = reactFlowInstanceRef.current?.getViewport().zoom;
    if (!element || zoom === undefined || zoom <= 0) return;
    const boost = zoom < 1 ? Math.min(1 / zoom, 4) : 1;
    element.style.setProperty("--aw-group-label-boost", boost.toFixed(2));
    element.style.setProperty("--aw-far-name", `${farNameSize(zoom).toFixed(1)}px`);
    const detail = detailLevel(
      zoom,
      element.dataset.detail as DetailLevel | undefined,
    );
    if (element.dataset.detail !== detail) element.dataset.detail = detail;
  }, [reactFlowInstanceRef]);

  const handleModalSave = useCallback(
    (updatedNode: Node<WorkflowCanvasNodeData>) => {
      const previousNode = nodesRef.current.find(
        (n) => n.id === updatedNode.id,
      );
      const replace = (nds: CanvasNode[]) =>
        nds.map((n) => (n.id === updatedNode.id ? updatedNode : n));

      // A gRPC call's outputs *are* its call type: unary has one unnamed output,
      // server-streaming has `ready` and `complete`. The edges leaving the node
      // are wired to those sockets, so switching the type without rewiring them
      // leaves a branch ReactFlow draws but the run never follows — or one it
      // follows but the canvas does not draw. Rewritten inside this same save,
      // so autosave and undo capture the node and its edges as one change.
      if (updatedNode.type === "grpc" && previousNode?.type === "grpc") {
        const callType = grpcCallType(updatedNode.data.config);
        if (grpcCallType(previousNode.data.config) !== callType) {
          const nextEdges = reconcileGrpcStreamEdges(
            edgesRef.current,
            updatedNode.id,
            callType,
          );
          if (nextEdges !== edgesRef.current) {
            // Same reason as `nodesRef` below: Ctrl+S in the editor saves right
            // after applying, before the re-render refreshes `edgesRef` — which
            // is the graph that save writes.
            edgesRef.current = nextEdges;
            setEdges(nextEdges);
          }
        }
      }

      // Ctrl+S in the node editor saves right after applying, before the
      // re-render that refreshes `nodesRef` — which is what the save reads.
      nodesRef.current = replace(nodesRef.current);
      setNodes(replace);
    },
    [setEdges, setNodes],
  );

  // ── Canvas drop ─────────────────────────────────────────────────────

  const { onDrop, onDragOver } = useCanvasDrop({
    reactFlowInstanceRef,
    setNodes,
    placeNode,
  });

  // ── Connect handler ─────────────────────────────────────────────────

  const { isValidConnection, onConnectEnd } = useAcyclicConnections(edgesRef);

  const onConnect = useCallback(
    (params: Connection) => {
      setEdges((eds) => {
        const currentNodes = nodesRef.current;
        const sourceNode = currentNodes.find((n) => n.id === params.source);
        const isAssertionSource = sourceNode?.type === "assertion";

        if (isAssertionSource && params.sourceHandle) {
          // The branch edge is built by hand, so ReactFlow's own dedupe (which
          // `addEdge` applies) does not run: a second drag between the same
          // nodes and handle would store two edges on one branch, and the write
          // that saves them refuses a duplicate connection. Drop it here.
          if (hasDuplicateConnection(eds, params)) return eds;

          // No `style`: `CustomEdge` reserves colour for run state, and the
          // pass/fail socket already identifies the branch. Styling it here
          // never survived a reload either — `canvasToWorkflow` strips
          // `style` — so the edge changed appearance between drawing it and
          // reopening the workflow. Only the label persists.
          const newEdge = {
            id: `reactflow__edge-${params.source}${params.sourceHandle || ""}-${params.target}${params.targetHandle || ""}`,
            ...params,
            type: "custom",
            label: params.sourceHandle === "pass" ? "Pass" : "Fail",
          } as Edge<WorkflowCanvasEdgeData>;
          return [...eds, newEdge];
        }

        const edgesWithNewConnection = addEdge(
          { ...params, type: "custom" } as Parameters<typeof addEdge>[0],
          eds,
        );

        if (edgesWithNewConnection.length === eds.length) {
          // addEdge deduped a connection that already exists; nothing to add.
          return eds;
        }

        const newEdge = edgesWithNewConnection[eds.length];

        const parallelEdges = eds.filter((e) => e.source === params.source);

        if (parallelEdges.length > 0) {
          const updatedEdges = eds
            .map((e): Edge<WorkflowCanvasEdgeData> => {
              if (e.source === params.source) {
                const branchIndex = parallelEdges.findIndex(
                  (pe) => pe.id === e.id,
                );
                return {
                  ...e,
                  // Neither `animated` nor `style`. The animated flag dashed
                  // and marched the edge forever, so a canvas with parallel
                  // branches was in permanent motion whether or not anything
                  // was running; `style` painted it a fixed colour, which
                  // `CustomEdge` then treated as the edge's own and never let
                  // run state overwrite. Neither survived a reload — the paths
                  // in `workflowCanvas.ts` set neither — so a branch edge also
                  // changed appearance between drawing it and reopening the
                  // workflow. The label is the part worth keeping: it persists.
                  label: `Branch ${branchIndex}`,
                } as Edge<WorkflowCanvasEdgeData>;
              }
              return e;
            })
            .concat([
              {
                ...newEdge,
                type: "custom",
                label: `Branch ${parallelEdges.length}`,
              } as Edge<WorkflowCanvasEdgeData>,
            ]);
          return updatedEdges as Edge<WorkflowCanvasEdgeData>[];
        }

        return edgesWithNewConnection as Edge<WorkflowCanvasEdgeData>[];
      });
    },
    [setEdges],
  );

  // ── Save workflow ────────────────────────────────────────────────────

  // The revision the canvas's graph is based on: the last server snapshot it
  // showed, or the answer to its last save. Every save asserts it, so a save
  // never silently replaces an edit an agent or another device made since.
  // Read when the save is sent, and saves are sent one at a time, so a save
  // queued behind another asserts the revision that one produced.
  const baseRevisionRef = useRef(workflow?.rev ?? 0);
  useEffect(() => {
    baseRevisionRef.current = workflow?.rev ?? 0;
  }, [workflow?.rev]);
  const saveQueueRef = useRef<Promise<boolean>>(Promise.resolve(true));

  // Resolves true once the graph is on the server (or there is no workflow to
  // save), false when the save was refused; every failure is toasted here.
  const sendSave = useCallback(
    async (silent: boolean, overwrite: boolean): Promise<boolean> => {
      if (!scope.workspaceId || !workflow) return true;

      try {
        const canonicalWorkflow = canvasToWorkflow(
          {
            nodes: nodesRef.current,
            edges: edgesRef.current,
            variables: workflowVariablesRef.current,
            browser: browserRef.current,
            selectedEnvironmentId: selectedEnvironment,
            canvasLayout: canvasLayoutRef.current,
          },
          workflow,
        );
        const workflowPayload = {
          nodes: canonicalWorkflow.nodes,
          edges: canonicalWorkflow.edges,
          variables: canonicalWorkflow.variables,
          browser: canonicalWorkflow.browser ?? {},
          canvasLayout: canonicalWorkflow.canvasLayout ?? null,
          selectedEnvironmentId:
            canonicalWorkflow.selectedEnvironmentId ?? null,
        };

        // An auto-save of the content the server already has would only move
        // `rev` under any agent that read it. Compared with the tab's copy at
        // send time, not the render's `workflow`: a save queued behind
        // another must compare with what that one wrote.
        if (silent && !overwrite && workflowId) {
          const serverCopy = useTabStore
            .getState()
            .tabs.find((tab) => tab.workflowId === workflowId)?.workflow;
          if (serverCopy && workflowContentEquals(canonicalWorkflow, serverCopy)) {
            useTabStore.getState().markClean(workflowId);
            return true;
          }
        }

        const nodeCount = workflowPayload.nodes.length;
        const edgeCount = workflowPayload.edges.length;
        if (silent && !canvasMatchesBaseline()) {
          canvasLog.warn("workflow-save-blocked", {
            workflowId,
            reason: "destructive-autosave-protection",
            baseline: hydratedBaselineRef.current,
            nodeCount,
            edgeCount,
          });
          return false;
        }

        let savedWorkflow: Workflow;
        try {
          savedWorkflow = WorkflowSchema.parse(
            await apiweave.workflows.update(
              scope.workspaceId,
              workflowId ?? "",
              overwrite
                ? workflowPayload
                : {
                    ...workflowPayload,
                    expectedRevision: baseRevisionRef.current,
                  },
            ),
          );
        } catch (error) {
          if (!(error instanceof IpcError)) throw error;
          // The main process says WHY it refused (a missing environment, a
          // stale workspace, a rejected node). Both the toast and the console
          // log must name that reason, or nobody — user or debugger — can tell
          // what to fix.
          const { detail, code, issues } = readSaveFailure(error);
          if (code === "conflict") {
            // Someone else's edit landed first. Neither side is thrown away
            // on our own: the server keeps theirs, the canvas keeps ours
            // (still unsaved), and the user picks.
            canvasLog.warn("workflow-save-conflict", { workflowId });
            toast.warning(
              `This workflow was changed elsewhere${offers("agents") ? " — by an agent or another device —" : ","} so your edits are not saved.`,
              {
                id: `workflow-save-error-${workflowId}`,
                duration: Infinity,
                action: {
                  label: "Load latest",
                  onClick: () => void reloadWorkflowFromServer(),
                },
                cancel: {
                  label: "Overwrite",
                  onClick: () => void saveWorkflowRef.current?.(false, true),
                },
              },
            );
            return false;
          }
          const cause =
            detail ??
            issues[0] ??
            (code ? `the request was rejected (${code})` : undefined);
          canvasLog.error("workflow-save-failed", {
            workflowId,
            code: code ?? null,
            detail: detail ?? null,
            issues,
          });
          toast.error(
            cause
              ? `Failed to save workflow — ${cause}`
              : "Failed to save workflow — your changes are not saved",
            { id: `workflow-save-error-${workflowId}` },
          );
          return false;
        }
        baseRevisionRef.current = savedWorkflow.rev;
        // A direct write, not `setHydratedBaseline`: this graph came from the
        // committed canvas, so there is no pending commit to wait for, and
        // raising the "canvas behind baseline" flag here would stall autosave.
        hydratedBaselineRef.current = { nodeCount, edgeCount };
        // A save follows every edit, so only a changed step count in the
        // sidebar row pays for a refetch; notes and frames are not steps.
        const savedNodeCount = toWorkflowListItem(savedWorkflow).nodeCount;
        const sidebar = useSidebarStore.getState();
        const sidebarRow = [...sidebar.workflows, ...sidebar.allWorkflows].find(
          (row) => row.workflowId === savedWorkflow.workflowId,
        );
        if (sidebarRow !== undefined && sidebarRow.nodeCount !== savedNodeCount) {
          sidebar.signalWorkflowsRefresh();
        }
        // This echo is our own graph coming back. Claim it before the tab
        // store hands it to `useHydration`, or the canvas re-hydrates from
        // its own save and drops the run it is displaying.
        noteSavedWorkflow(savedWorkflow);
        // Workflow first, then clean: markClean drops a restored draft, and
        // hydration must never see the draft gone while the tab still
        // holds the pre-save workflow, or it re-hydrates from that.
        useTabStore
          .getState()
          .replaceTabWorkflow(workflowId ?? "", savedWorkflow);
        // Only if the canvas still holds what this save wrote: an edit made
        // while the request was in flight is not on the server, and with
        // auto-save off nothing else would clear the flag later — the tab's
        // dot and the status bar would claim "Saved" over unsaved work.
        markTabCleanIfSaved(workflowId ?? "", savedWorkflow, {
          nodes: nodesRef.current,
          edges: edgesRef.current,
          variables: workflowVariablesRef.current,
          browser: browserRef.current,
          selectedEnvironmentId: selectedEnvironmentRef.current,
          canvasLayout: canvasLayoutRef.current,
        });
        return true;
      } catch (error) {
        // The save never reached the server: the canvas state failed local
        // validation, or the IPC call itself threw. Log the full error for the
        // debugging session and put its most specific sentence in the toast.
        const cause = describeThrownSaveError(error);
        canvasLog.error("workflow-save-failed", {
          workflowId,
          cause: cause ?? null,
          error,
        });
        toast.error(
          cause
            ? `Failed to save workflow — ${cause}`
            : "Failed to save workflow — your changes are not saved",
          { id: `workflow-save-error-${workflowId}` },
        );
        return false;
      }
    },
    [
      workflowId,
      scope.workspaceId,
      selectedEnvironment,
      workflow,
      noteSavedWorkflow,
      reloadWorkflowFromServer,
    ],
  );

  // Import to nodes writes only `nodeTemplates`, which no canvas save sends,
  // yet it bumps the revision every save asserts. Left untracked, the user's
  // next save fails as a conflict blamed on someone else, and "Load latest"
  // throws their unsaved edits away.
  const handleTemplatesSaved = useCallback(
    (savedWorkflow: Workflow) => {
      if (
        !workflowId ||
        !writeFollowsBaseRevision(baseRevisionRef.current, savedWorkflow.rev)
      ) {
        return;
      }
      baseRevisionRef.current = savedWorkflow.rev;
      // Its graph is the one the canvas was hydrated from; claim it, or
      // hydration repaints the canvas over the user's unsaved edits.
      noteSavedWorkflow(savedWorkflow);
      useTabStore.getState().replaceTabWorkflow(workflowId, savedWorkflow);
    },
    [workflowId, noteSavedWorkflow],
  );

  /** `overwrite` drops the revision check: the user chose to replace a newer server copy. */
  const saveWorkflow = useCallback(
    (silent = false, overwrite = false): Promise<boolean> => {
      const sent = saveQueueRef.current.then(() => {
        if (savesHeldRef.current || isHeldForAgent(scope.workspaceId)) {
          if (scope.workspaceId && workflowId)
            noteSkippedSave(scope.workspaceId, workflowId);
          return false;
        }
        return trackSaveState(workflowId, () => sendSave(silent, overwrite));
      });
      saveQueueRef.current = sent;
      return sent;
    },
    [sendSave, workflowId, scope.workspaceId],
  );

  // Keep the run hook's flush pointer at the latest saveWorkflow closure.
  saveWorkflowRef.current = saveWorkflow;

  // Version history restore: unsaved edits are saved first, so the restore
  // keeps them as a version too, then the revision is written back at the
  // revision this canvas is on and the canvas shows the result.
  const restoreRevision = useCallback(
    async (revisionId: string): Promise<void> => {
      const workspaceId = scope.workspaceId;
      if (!workspaceId || !workflowId) return;
      await restoreAfterSave(
        () => saveWorkflow(false),
        () =>
          apiweave.workflows.restoreRevision({
            workspaceId,
            workflowId,
            revisionId,
            expectedRevision: baseRevisionRef.current,
          }),
        () => reloadWorkflowFromServer(),
      );
      toast.success("Version restored");
    },
    [scope.workspaceId, workflowId, saveWorkflow, reloadWorkflowFromServer],
  );

  // ── Undo / redo ──────────────────────────────────────

  // Same merge `showWorkflow` uses: a snapshot carries the persisted graph
  // only, so the run the user is looking at has to be carried across the swap
  // rather than restored from a state that never held it.
  const applyHistoryEntry = useCallback(
    (entry: CanvasHistoryEntry) => {
      setNodes((previousNodes) =>
        preserveCanvasRuntimeState(entry.nodes, previousNodes),
      );
      setEdges(entry.edges.slice());
      updateVariables(entry.variables);
      setBrowser(entry.browser);
      setCanvasLayout(entry.canvasLayout);
    },
    [setNodes, setEdges, updateVariables, setBrowser, setCanvasLayout],
  );

  const { undo, redo, canUndo, canRedo } = useCanvasHistory({
    nodes,
    edges,
    variables: workflowVariables,
    browser: workflowBrowser,
    canvasLayout,
    resetKey: hydrationVersionRef.current,
    enabled: isHydrated,
    apply: applyHistoryEntry,
  });

  const recording = useBrowserRecording({
    workflowId,
    workspaceId: scope.workspaceId ?? undefined,
    environmentId: selectedEnvironment,
    isHydrated,
    isRunning,
    nodesRef,
    edgesRef,
    setNodes,
    setEdges,
    adoptBrowser,
    saveWorkflowRef,
    revealStep: reveal,
    resetKey: hydrationVersionRef.current + hydrationVersion,
  });

  const turnIntoExtract = useTurnIntoExtract({ nodes, nodesRef, setNodes });

  const makeStepVariable = useMakeStepVariable({
    nodes,
    nodesRef,
    setNodes,
    // A name an extractor produces is taken too: it is not a stored variable,
    // but the canvas resolves it exactly as it resolves one.
    variables: availableVariables,
    setVariable: updateVariable,
  });

  const stepReplay = useStepReplay({
    workflowId,
    workspaceId: scope.workspaceId ?? undefined,
    environmentId: selectedEnvironment,
    isHydrated,
    isRunning,
    nodesRef,
    edgesRef,
    setNodes,
    saveWorkflowRef,
  });

  /** The step menu's browser-step actions, each offered only on the steps it can act on. */
  const browserStepActions = [
    { key: "repick-element", icon: Crosshair, label: "Re-pick element", offered: stepReplay.canRepick, run: stepReplay.repick },
    { key: "rerecord-from-here", icon: Circle, label: "Re-record from here", offered: stepReplay.canRerecord, run: stepReplay.rerecord },
    { key: "record-after-step", icon: CirclePlus, label: "Record after this step", offered: stepReplay.canRecordAfter, run: stepReplay.recordAfter },
    { key: "turn-into-extract", icon: Download, label: "Turn into extract", offered: turnIntoExtract.canTurn, run: turnIntoExtract.start },
    { key: "make-variable", icon: Variable, label: "Make value a variable", offered: makeStepVariable.canMake, run: makeStepVariable.start },
  ];

  const needsReviewNodeCount = useMemo(
    () =>
      nodes.filter(
        (node) =>
          node.type === "browser" &&
          isNeedsReviewConfig(node.data.config),
      ).length,
    [nodes],
  );
  const firstNeedsReviewNodeId = useMemo(
    () =>
      firstNodeInChainOrder(
        { nodes, edges },
        (node) =>
          node.type === "browser" &&
          isNeedsReviewConfig(node.data.config),
      ),
    [edges, nodes],
  );

  // The open editor's step repairs, through the same canvas paths as the node
  // menu: each is one node edit so undo takes the whole repair back.
  const browserStepRepair = useMemo(() => {
    if (modalNode === null) return null;
    const nodeId = modalNode.id;
    return {
      canRepick: stepReplay.canRepick(nodeId),
      canRerecord: stepReplay.canRerecord(nodeId),
      repick: () => {
        closeNodeEditor();
        stepReplay.repick(nodeId);
      },
      rerecord: () => {
        closeNodeEditor();
        stepReplay.rerecord(nodeId);
      },
      deleteNode: () => {
        closeNodeEditor();
        // On the real graph, not `deleteElements`: Map draws a step in a closed
        // chapter as not deletable, which guards the Delete key, and this one
        // was asked for by name. Both sets land in one render: one undo step.
        setNodes((current) => current.filter((node) => node.id !== nodeId));
        setEdges((current) =>
          current.filter((edge) => edge.source !== nodeId && edge.target !== nodeId),
        );
      },
    };
  }, [closeNodeEditor, modalNode, setNodes, setEdges, stepReplay]);

  // The request is global (the trigger sits inside a node); only the canvas
  // holding that node resolves it and renders the menu.
  const menuNode =
    nodeMenu === null
      ? null
      : (nodes.find((node) => node.id === nodeMenu.nodeId) ?? null);
  const menuNodeRunnable =
    menuNode !== null && asPresetNodeType(menuNode.type) !== null;

  const canvasTipContext = useMemo(() => {
    const selection = selectedIds(nodes);
    const selected = nodes.filter((node) => selection.has(node.id));
    const hasUnconnectedNode = nodes.some(
      (node) =>
        !isFrameNode(node) &&
        node.type !== "note" &&
        node.type !== "start" &&
        node.type !== "end" &&
        !edges.some(
          (edge) => edge.source === node.id || edge.target === node.id,
        ),
    );
    return {
      isRunning,
      canGroup:
        selected.length >= 2 &&
        selected.every(
          (node) => !isFrameNode(node) && node.parentId === undefined,
        ),
      canUngroup: selectedFrameIds(nodes, selection).size > 0,
      canUndo,
      hasUnconnectedNode,
    };
  }, [canUndo, edges, isRunning, nodes]);
  const { tip: canvasTip, dismiss: dismissCanvasTip } =
    useCanvasTip(canvasTipContext);

  useCanvasKeyboardShortcuts({
    isEditorOverlayOpen,
    isRunning,
    onSave: () => saveWorkflow(false),
    onRun: runWorkflow,
    onToggleJsonEditor: () => {
      if (!isHydrated) {
        toast.info("Workflow is still loading. Try JSON again in a moment.");
        return;
      }
      setShowJsonEditor(true);
    },
    onFocusDirection: focusDirection,
    onUndo: undo,
    onRedo: redo,
    onGroup: groupSelected,
    onUngroup: ungroupSelected,
    onOpenCommandPalette: () => setIsCommandPaletteOpen(true),
  });

  // ── JSON editor ──────────────────────────────────────────────────────

  const workflowJsonMemo = useMemo(
    (): WorkflowJsonData => ({
      browser: workflowBrowser,
      nodes: nodes.map((node) => ({
        nodeId: node.id,
        type: node.type ?? "",
        ...(node.data.label ? { label: node.data.label } : {}),
        position: node.position,
        // Without this, opening the JSON editor and applying it unframed every
        // grouped node on the canvas.
        ...(node.parentId === undefined ? {} : { parentId: node.parentId }),
        config: node.data.config || {},
      })),
      edges: edges.map((edge) => ({
        edgeId: edge.id,
        source: edge.source,
        target: edge.target,
        ...(edge.sourceHandle ? { sourceHandle: edge.sourceHandle } : {}),
        ...(edge.targetHandle ? { targetHandle: edge.targetHandle } : {}),
        ...(typeof edge.label === "string" ? { label: edge.label } : {}),
      })),
      variables: workflowVariables,
    }),
    [nodes, edges, workflowVariables, workflowBrowser],
  );

  const handleJsonApply = useCallback(
    async (parsed: Record<string, unknown>) => {
      try {
        if (!scope.workspaceId || !workflowId || !workflow) return;
        const editedWorkflow = WorkflowSchema.parse({
          ...workflow,
          nodes: parsed.nodes,
          edges: parsed.edges,
          variables: parsed.variables ?? workflowVariables,
          browser: parsed.browser ?? workflowBrowser,
        });
        const savedWorkflow = WorkflowSchema.parse(
          await apiweave.workflows.update(scope.workspaceId, workflowId, {
            nodes: editedWorkflow.nodes,
            edges: editedWorkflow.edges,
            variables: editedWorkflow.variables,
            browser: editedWorkflow.browser ?? {},
            // The positions above are the canvas's, so the layout that made them goes too.
            canvasLayout: canvasLayoutRef.current,
            expectedRevision: workflow.rev,
          }),
        );
        const canvasState = workflowToCanvas(savedWorkflow);
        setHydratedBaseline({
          nodeCount: canvasState.nodes.length,
          edgeCount: canvasState.edges.length,
        });
        noteSavedWorkflow(savedWorkflow);
        showWorkflow(canvasState, savedWorkflow);

        setShowJsonEditor(false);
        toast.success("Workflow updated from JSON editor");
      } catch (err) {
        canvasLog.error("JSON editor save error:", err);
        if (err instanceof IpcError && err.code === "conflict") {
          toast.error(
            "This workflow was changed elsewhere since the editor opened — reopen it to edit the latest version",
          );
          return;
        }
        const failure =
          err instanceof IpcError ? readSaveFailure(err) : undefined;
        const cause =
          failure?.issues[0] ?? failure?.detail ?? describeThrownSaveError(err);
        toast.error(cause ? `Save failed — ${cause}` : "Save failed -- see console");
      }
    },
    [
      showWorkflow,
      workflowId,
      scope.workspaceId,
      workflow,
      workflowVariables,
      workflowBrowser,
      noteSavedWorkflow,
    ],
  );

  // ── Auto-save ────────────────────────────────────────────────────────

  const flushAutoSave = useAutoSave({
    workflowId,
    autoSaveEnabled: autoSaveEnabled && !isRunning && !isSwaggerRefreshing,
    isHydrated,
    nodes,
    edges,
    workflowVariables,
    workflowBrowser,
    selectedEnvironment,
    canvasLayout,
    // Every graph the server puts on the canvas is a new baseline, not an
    // edit: `showWorkflow`'s live snapshots and useHydration's re-hydrations
    // (a renamed workflow, a reload) both replace it.
    resetSnapshotKey: hydrationVersionRef.current + hydrationVersion,
    saveWorkflow,
  });

  useCanvasPendingEdits({
    workflowId,
    isHydrated,
    flush: flushAutoSave,
    save: async () => {
      await saveWorkflowRef.current?.(false);
    },
    hold: async () => {
      savesHeldRef.current = true;
      await saveQueueRef.current;
      return () => {
        savesHeldRef.current = false;
      };
    },
    settled: () => saveQueueRef.current,
    show: (incoming) => {
      noteSavedWorkflow(incoming);
      showWorkflow(workflowToCanvas(incoming), incoming);
    },
    readCanvas: () => ({
      nodes: nodesRef.current,
      edges: edgesRef.current,
      variables: workflowVariablesRef.current,
      browser: browserRef.current,
      canvasLayout: canvasLayoutRef.current,
    }),
  });

  // Every new workflow is seeded with `start` and `end`, so "empty" is "nothing
  // but the two endpoints" — key it off the node count alone and the hint never
  // appears once.
  const isCanvasEmpty = useMemo(
    () => nodes.every((n) => n.type === "start" || n.type === "end"),
    [nodes],
  );

  const rfInstanceRef = useRef<ReactFlowInstance<
    CanvasNode,
    CanvasEdge
  > | null>(null);

  const handleInit = useCallback(
    (instance: ReactFlowInstance<CanvasNode, CanvasEdge>) => {
      rfInstanceRef.current = instance;
      (reactFlowInstanceRef as React.MutableRefObject<unknown>).current =
        instance;
      setHasFlowInstance(true);
    },
    [],
  );

  // Position changes flow through onNodesChange, so the 700ms autosave persists them.
  const applyLayout = useCallback((layout: CanvasLayout) => {
    // Re-laying out the graph and then fitting it is a camera act of its own; a
    // run camera still following would take the view straight back off it.
    suspendFollow();
    // Before the positions change, so the steps are already marked when they move.
    const duration = startGlide();
    // A map frames its chapters first; any other layout drops the found ones.
    setNodes((nds) =>
      autoLayoutRootNodes(regroupCanvas(layout, nds, edgesRef.current), edgesRef.current, layout),
    );
    // In the same render as the positions: one undo step and one save.
    setCanvasLayout(layout);
    const options = fitViewOptionsFor(canvasPrefs.minimapVisible, layout === "map");
    requestAnimationFrame(() => rfInstanceRef.current?.fitView({ ...options, duration }));
  }, [setNodes, setCanvasLayout, suspendFollow, canvasPrefs.minimapVisible, startGlide]);
  /** A layout that would remove the map's own chapters, until the user answers. */
  const [leavingTo, setLeavingTo] = useState<CanvasLayout | null>(null);
  const requestLayout = useCallback(
    (layout: CanvasLayout) => {
      if (
        canvasLayoutRef.current === "map" &&
        layout !== "map" &&
        autoChapterCount(asChapterNodes(nodesRef.current)) > 0
      ) {
        setLeavingTo(layout);
        return;
      }
      applyLayout(layout);
    },
    [applyLayout],
  );
  const defaultLayout = useCanvasSettingsStore((s) => s.defaultLayout);
  const handleAutoLayout = useCallback(
    () => requestLayout(defaultLayout),
    [requestLayout, defaultLayout],
  );
  const openLayoutSettings = useCallback(
    () => navigate(`/personal/${scope.workspaceSlug ?? "personal"}/settings/canvas`),
    [navigate, scope.workspaceSlug],
  );

  const openEnvironmentSettings = useCallback(
    () => navigate(`/personal/${scope.workspaceSlug ?? "personal"}/settings/environments`),
    [navigate, scope.workspaceSlug],
  );

  /** A new step on a line: connected, given room, and opened to be filled in. */
  const addOnLine = useCallback(
    (edgeId: string, template: CanvasNodeTemplate) => {
      const node = createCanvasNode(template, { x: 0, y: 0 });
      const next = insertOnEdge(nodesRef.current, edgesRef.current, edgeId, node, canvasLayout);
      if (!next) {
        toast.info("That connection is no longer in this workflow.");
        return;
      }
      // One turn, so one undo step. The refs first: the editor and the camera
      // read them before the next render.
      nodesRef.current = next.nodes;
      edgesRef.current = next.edges;
      setNodes(next.nodes);
      setEdges(next.edges);
      selectedNodeRef.current = next.nodes.find((item) => item.id === node.id) ?? null;
      openEditableNode(node.id);
      // Once it is drawn. A locked camera stays where it is.
      requestAnimationFrame(() => {
        if (!lockedRef.current) showStepRef.current(node.id);
      });
    },
    [canvasLayout, openEditableNode, setEdges, setNodes],
  );

  const addCommandNode = useCallback(
    (template: CanvasNodeTemplate) => {
      // In a workflow with no step yet there is one place it can be meant for.
      const line = onlyLine(nodesRef.current, edgesRef.current);
      if (line !== null && canStandOnLine(template.type)) {
        addOnLine(line, template);
        return;
      }
      const canvasBounds = canvasRef.current?.getBoundingClientRect();
      const instance = reactFlowInstanceRef.current;
      if (!canvasBounds || !instance) return;

      const position = instance.screenToFlowPosition({
        x: canvasBounds.left + canvasBounds.width / 2,
        y: canvasBounds.top + canvasBounds.height / 2,
      });
      setNodes((currentNodes) => placeNode(currentNodes, createCanvasNode(template, position)));
    },
    [addOnLine, placeNode, setNodes],
  );

  const addContextMenuNode = useCallback(
    (template: CanvasNodeTemplate) => {
      if (!nodeContextMenu) return;
      if (nodeContextMenu.edgeId !== undefined) {
        addOnLine(nodeContextMenu.edgeId, template);
      } else {
        setNodes((currentNodes) =>
          placeNode(currentNodes, createCanvasNode(template, nodeContextMenu.position)),
        );
      }
      setNodeContextMenu(null);
    },
    [addOnLine, nodeContextMenu, placeNode, setNodes],
  );

  // The toolbar and the command palette open the Runs tab and put focus in it;
  // a jump opens it too but leaves focus for the run view's heading.
  const openRunsPanel = useCallback(() => {
    onOpenRunsPanel();
    useCanvasStore.getState().requestRunsFocus();
  }, [onOpenRunsPanel]);

  const canBranch = useWorkspaceSwitcherStore(
    (state) => state.statuses.get(scope.workspaceId ?? "")?.tracked === true,
  );

  const commands = useMemo(
    () =>
      createCanvasCommandRegistry({
        isHydrated,
        isRunning,
        canUndo,
        canRedo,
        isLocked: canvasPrefs.locked,
        snapToGrid: canvasPrefs.snapToGrid,
        save: () => {
          void saveWorkflow(false);
        },
        run: runWorkflow,
        autoLayout: handleAutoLayout,
        arrange: requestLayout,
        isMap,
        closeAllChapters: closeAll,
        openJsonEditor: () => setShowJsonEditor(true),
        openImport: () => setShowImportToNodes(true),
        openRuns: openRunsPanel,
        openTutorials: () => {
          const { orgSlug, workspaceSlug } = resolveTutorialScope(
            location.pathname,
          );
          navigate(tutorialLibraryHref(orgSlug, workspaceSlug));
        },
        undo,
        redo,
        group: groupSelected,
        ungroup: ungroupSelected,
        toggleLock: () =>
          useCanvasPrefsStore
            .getState()
            .setCanvasPrefs({ locked: !canvasPrefs.locked }),
        toggleSnapToGrid: () =>
          useCanvasPrefsStore
            .getState()
            .setCanvasPrefs({ snapToGrid: !canvasPrefs.snapToGrid }),
        editSelectedNode,
        addNode: addCommandNode,
        canBranch,
        switchWorkspace: useWorkspaceSwitcherStore.getState().openMenu,
        newBranch: () => {
          if (scope.workspaceId)
            useWorkspaceSwitcherStore.getState().openNewBranch(scope.workspaceId);
        },
      }),
    [
      addCommandNode,
      canBranch,
      scope.workspaceId,
      requestLayout,
      isMap,
      closeAll,
      canRedo,
      canUndo,
      canvasPrefs.locked,
      canvasPrefs.snapToGrid,
      groupSelected,
      handleAutoLayout,
      isHydrated,
      isRunning,
      location.pathname,
      navigate,
      openRunsPanel,
      redo,
      runWorkflow,
      saveWorkflow,
      editSelectedNode,
      undo,
      ungroupSelected,
    ],
  );


  /*
   * The camera moves during a run, and only during a run — see `useRunCamera`.
   *
   * The rule this replaced was "the camera never moves", on the grounds that
   * moving it out from under someone watching a specific node discards where
   * they chose to look. That reasoning was right and still holds; what was wrong
   * was the conclusion. On a 130-node workflow, fit-view renders every node a
   * few pixels wide, so "where they chose to look" was nowhere: the run played
   * out too small to read and the choice was theoretical.
   *
   * So the camera follows the run, and the original objection becomes the
   * constraint rather than the verdict: the first pan, zoom, node click or drag
   * hands it straight back and nothing takes it again except the pill. Outside a
   * run nothing here moves the camera — the one exception is the opening view
   * applied once at mount (see the "Opening view" block above), and every later
   * visit to the tab restores where the user left it instead. Fitting the whole
   * graph is a deliberate act, via the auto-layout control and ReactFlow's own
   * fit-view button, and that includes the end of a run: the camera stays where
   * the last node was rather than pulling back out to the overview it was called
   * in to escape.
   */

  return (
    <main
      ref={canvasRef}
      // `opacity`, not `display`: ReactFlow and the toolbar both have to lay
      // out and measure while hidden. Not `visibility` either — ReactFlow puts
      // an inline `visibility: visible` on every measured node, which beats an
      // inherited `hidden`. Children only, so the surface itself is painted
      // from the first frame. See `isOpeningViewApplied`.
      className={`w-full h-full min-h-0 relative overflow-hidden bg-surface-sunken text-text-primary transition-colors duration-300 ${isOpeningViewApplied ? "" : "*:opacity-0 *:pointer-events-none"}`}
      aria-label="Workflow canvas"
      aria-busy={!isOpeningViewApplied}
      onMouseDownCapture={closeNodeMenuOnCanvasPress}
    >
      {/* Removed: a second, static 32px line grid drawn over this one. It was
          pinned to the viewport rather than the canvas, so it did not move
          when the canvas did — the exact opposite of what a backdrop is for.
          The dot grid below is the surface; it pans and zooms with the graph. */}
      <EdgeRoutesContext.Provider value={edgeRoutes}>
      <FrameActionsContext.Provider value={frameActions}>
      <NodeOutputsProvider getNodeOutput={getNodeOutput}>
      <RealEdgesContext.Provider value={isMap ? edges : null}>
      <InsertOnEdgeContext.Provider value={canvasPrefs.locked ? null : openLineMenu}>
        <ReactFlow
          className="relative z-10 bg-transparent"
          style={reactFlowStyle}
          // Bottom-left and inset past the Controls column. The default
          // bottom-right corner is where the minimap and the "+" action stack
          // live, and the credit was reading as a grey plate under their edge.
          attributionPosition="bottom-left"
          nodes={mapView.nodes}
          edges={mapView.edges}
          onNodesChange={mapView.onNodesChange}
          onEdgesChange={mapView.onEdgesChange}
          onConnect={onConnect}
          onConnectEnd={onConnectEnd}
          isValidConnection={isValidConnection}
          onNodeClick={onNodeClick}
          onPaneClick={onPaneClick}
          onPaneContextMenu={onPaneContextMenu}
          onNodeDragStart={onNodeDragStart}
          onNodeDragStop={onNodeDragStop}
          onNodeDoubleClick={onNodeDoubleClick}
          onKeyDownCapture={onNodeKeyDownCapture}
          {...interaction}
          // The pane double-click is ours now — see `onPaneDoubleClick`.
          zoomOnDoubleClick={false}
          onDoubleClick={onPaneDoubleClick}
          // Partial: a box only has to touch a node to take it, which is what
          // makes a drag-select over a dense graph usable.
          selectionMode={SelectionMode.Partial}
          // ReactFlow passes the d3 source event through, and its own transitions
          // have none — so this fires with an event only when a hand is actually
          // on the canvas, including one that grabs it mid-glide.
          onMoveStart={handleMoveStart}
          onMove={handleMove}
          onMoveEnd={handleMoveEnd}
          onBeforeDelete={handleBeforeDelete}
          onInit={handleInit}
          onDrop={onDrop}
          onDragOver={onDragOver}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          defaultEdgeOptions={defaultEdgeOptions}
          connectionLineType={ConnectionLineType.Bezier}
          connectionLineStyle={connectionLineStyle}
          fitViewOptions={fitViewOptions}
          minZoom={0.02}
          maxZoom={2.5}
          deleteKeyCode={deleteKeyCode}
          multiSelectionKeyCode={multiSelectionKeyCode}
          // While the run camera moves, only the slice of the graph it frames is
          // mounted — a 130-node workflow keeps about a dozen nodes in the DOM
          // instead of all of them, and that is the per-frame cost `setViewport`
          // pays on every write. Off-screen nodes keep their measured dimensions,
          // so the minimap and the camera keep their positions without them.
          //
          // Never while idle: a shell resize plus `fitView` can run before the
          // container settles, and React Flow then prunes edges whose handle
          // bounds are momentarily missing (issue #106). The camera only needs
          // the pruning while it is actually moving.
          onlyRenderVisibleElements={isFollowingRun || isCameraMoving}
        >
          {/* Reports when every node has been measured; the opening view waits
              for it. Renders nothing. */}
          <NodesInitializedProbe onChange={setNodesInitialized} />

          <StepEditToolbar onEdit={openEditableNode} />

          {/* The grid should be felt, not read.
              Validation step 2: Background dots repaint every pan frame (SVG pattern).
              Keep enabled for now — next toggle to test is commenting this out.
              Gap 24 (~30% fewer dots than 20) is the sweet spot if kept. */}
          <Background
            variant={BackgroundVariant.Dots}
            gap={24}
            // Bigger, and quieter than it looks: 22% of `--aw-text-muted` used
            // to be 22% of a solid grey, and that token is now itself an alpha
            // of the tint — so the same number lands at about 0.13 rather than
            // 0.22. A 1px dot at that strength disappears the moment anyone
            // zooms out, and the canvas stops reading as a surface at all;
            // 2.5px survives the zoom without getting louder up close.
            size={2.5}
            color="color-mix(in srgb, var(--aw-text-muted) 22%, transparent)"
          />

          <Controls
            position="bottom-left"
            style={controlsStyle}
            fitViewOptions={fitViewOptions}
            showInteractive={false}
            // These move the camera through ReactFlow's own transitions, which
            // carry no source event — so `onMoveStart` cannot tell them apart from
            // the run camera's moves. They are the most deliberate camera acts
            // there are, so they are reported here instead.
            onZoomIn={suspendFollow}
            onZoomOut={suspendFollow}
            onFitView={suspendFollow}
          >
            <LayoutMenu
              current={canvasLayout}
              defaultLayout={defaultLayout}
              onApply={requestLayout}
              onChangeDefault={openLayoutSettings}
            />
          </Controls>

          {/* Only while a run is still going and the user has taken the camera:
              the way back has to be one click, or looking at something mid-run
              costs you the rest of the run.

              Lifted above the floating status bar by the same shared clearance
              the bar's own geometry defines: the two are centred on the same
              line, so one number keeps the pill off it at every width. */}
          {isFollowingRun && isFollowSuspended && (
            <FlowPanel
              position="bottom-center"
              style={{ marginBottom: StatusBarClearance }}
            >
              <RunFollowPill onResume={resumeFollow} />
            </FlowPanel>
          )}

          {/* The action stack in AddNodesPanel sits directly above this, keyed off
              the same shared geometry — see constants/CanvasChrome. Frozen while
              the run camera is mid-motion, so following a run costs the minimap
              no repaints. Off by default: the canvas is the product, and the map
              is available from App Settings → Canvas when it is wanted. */}
          {canvasPrefs.minimapVisible && (
            <RunMiniMap
              nodes={mapView.minimapNodes}
              frozen={isCameraMoving || isUserPanning}
              position="bottom-right"
              paint={{
                nodeColor: minimapNodeColor,
                nodeStrokeColor: minimapNodeStroke,
                nodeStrokeWidth: 1,
              }}
              style={miniMapStyle}
              zoomable
              pannable
            />
          )}
        </ReactFlow>
      </InsertOnEdgeContext.Provider>
      </RealEdgesContext.Provider>
      </NodeOutputsProvider>
      </FrameActionsContext.Provider>
      </EdgeRoutesContext.Provider>

      {isCanvasEmpty && <EmptyCanvasHint firstStep={!canvasPrefs.locked && onlyLine(nodes, edges) !== null} />}

      <ConfirmDialog
        open={leavingTo !== null}
        onClose={() => setLeavingTo(null)}
        onConfirm={() => leavingTo && applyLayout(leavingTo)}
        intent="warning"
        {...(leavingTo ? leavingMapText(nodes, leavingTo) : { message: "" })}
        cancelLabel="Keep the map"
      />

      <CanvasToolbar
        onSave={() => saveWorkflow(false)}
        onUndo={undo}
        onRedo={redo}
        canUndo={canUndo}
        canRedo={canRedo}
        onGroup={groupSelected}
        onUngroup={ungroupSelected}
        canGroup={canvasTipContext.canGroup}
        canUngroup={canvasTipContext.canUngroup}
        onRuns={openRunsPanel}
        onMoveToProject={() => setShowMoveToProject(true)}
        onBrowserSettings={() => setShowBrowserDialog(true)}
        onVersionHistory={() => setShowVersionHistory(true)}
        onJsonEditor={() => {
          if (!isHydrated) {
            toast.info(
              "Workflow is still loading. Try JSON again in a moment.",
            );
            return;
          }
          setShowJsonEditor(true);
        }}
        onImport={() => setShowImportToNodes(true)}
        onCommandPalette={() => setIsCommandPaletteOpen(true)}
        onRun={runWorkflow}
        onRunWithData={(file) => void runWorkflowWithData(file)}
        onLoad={() => setShowLoadDialog(true)}
        onCancel={cancelRun}
        onRerunFailed={() => void rerunFailed()}
        onRunFromFailedNode={(nodeId) =>
          runFromNode(nodeId, resumeSourceRunId ?? undefined)
        }
        isRunning={isRunning}
        waitingFor={waitingFor}
        iteration={currentIteration}
        environments={environments}
        {...(selectedEnvironment ? { selectedEnvironment } : {})}
        onRefreshSwagger={handleManualSwaggerRefresh}
        isSwaggerRefreshing={isSwaggerRefreshing}
        hasOpenApiSource={hasOpenApiSource}
        resumeOptions={resumeOptions}
        isResumeLoading={isResumeLoading}
        onEnvironmentSettings={openEnvironmentSettings}
        onEnvironmentChange={(val) => {
          const processed = val && val.trim() ? val.trim() : null;
          const wfId = workflowId ?? "";
          if (processed) {
            useEnvironmentStore.getState().setSelectedEnv(wfId, processed);
            useEnvironmentStore.getState().setDefaultEnv(processed);
          } else {
            useEnvironmentStore.getState().clearSelectedEnv(wfId);
          }
        }}
        workflowId={workflowId ?? ""}
        recording={{
          ...recording.control,
          needsReviewCount: needsReviewNodeCount,
          ...(firstNeedsReviewNodeId === undefined
            ? {}
            : {
                onReviewNeedsReview: () =>
                  selectAndFrame(firstNeedsReviewNodeId),
              }),
        }}
      />

      <PromptDialog
        open={recording.dialog.open}
        onClose={recording.dialog.onClose}
        onSubmit={recording.dialog.onStart}
        title="Record browser steps"
        message="A browser opens on this page. Click and type through the flow: each action becomes a step here. Typed values that match an environment variable or a secret are saved as {{env.*}} and {{secrets.*}}, never as text. Close the browser or press Stop when you are done."
        defaultValue={recording.dialog.defaultUrl}
        placeholder="{{env.BASE_URL}}/login"
        submitLabel="Start recording"
        completeReferences
        icon={Globe}
      />

      <AddNodesPanel
        isModalOpen={!!modalNode}
        showVariablesPanel={showVariablesPanel}
        onShowVariablesPanel={onShowVariablesPanel}
        workspaceId={scope.workspaceId ?? ""}
        onAddNode={addCommandNode}
      />

      {nodeContextMenu && (
        <CanvasNodeContextMenu
          x={nodeContextMenu.x}
          y={nodeContextMenu.y}
          workspaceId={scope.workspaceId ?? ""}
          onSelect={addContextMenuNode}
          onClose={() => setNodeContextMenu(null)}
          {...(nodeContextMenu.above === undefined ? {} : { above: nodeContextMenu.above })}
          {...(isMap && nodeContextMenu.edgeId === undefined
            ? {
                onCloseChapters: () => {
                  closeAll();
                  setNodeContextMenu(null);
                },
              }
            : {})}
        />
      )}

      {nodeMenu && menuNode && (
        <ContextMenu
          // A menu moving to another node is a new menu: remount so focus
          // lands on its first row again.
          key={nodeMenu.nodeId}
          x={nodeMenu.x}
          y={nodeMenu.y}
          label="Node actions"
          onClose={closeNodeMenu}
          items={buildNodeMenuItems({
            // The same narrow type drives both: only a step has something to
            // run and a config to keep.
            editable: isEditableNode(menuNode),
            onEdit: () => openNodeEditor(menuNode),
            runnable: menuNodeRunnable,
            presetable: menuNodeRunnable,
            collapsible: nodeMenu.collapsible,
            isExpanded: menuNodeExpanded,
            stepActions: browserStepActions
              .filter((action) => action.offered(menuNode.id))
              .map(({ key, icon, label, run }) => ({
                key,
                icon,
                label,
                onSelect: () => run(menuNode.id),
              })),
            shortcuts: {
              duplicate: shortcutLabel("duplicate"),
              copy: shortcutLabel("copy"),
              delete: shortcutLabel("delete"),
            },
            onRunFrom: () =>
              useCanvasStore.getState().runFromNode(menuNode.id),
            onDuplicate: () =>
              useCanvasStore.getState().duplicateNode(menuNode.id),
            onCopy: () => useCanvasStore.getState().copyNode(menuNode.id),
            onSavePreset: () =>
              useCanvasStore.getState().savePresetFromNode(menuNode.id),
            onToggleExpand: () =>
              useCanvasStore
                .getState()
                .setNodeExpanded(menuNode.id, !menuNodeExpanded),
            // Through ReactFlow, like the Delete key: `onBeforeDelete` frees a
            // frame's members and `handleNodesChange` removes the edges.
            onDelete: () => {
              void reactFlowInstanceRef.current?.deleteElements({
                nodes: [{ id: menuNode.id }],
              });
            },
          })}
        />
      )}

      {canvasPrefs.tipsEnabled && canvasTip && !isRunning && (
        <CanvasTip
          tip={canvasTip}
          shortcut={
            canvasTip.chord ? shortcutLabel(canvasTip.chord) : null
          }
          onDismiss={() => dismissCanvasTip(canvasTip.id)}
        />
      )}

      {isCommandPaletteOpen && (
        <Suspense fallback={null}>
          <CommandPalette
            open
            commands={commands}
            workspaceId={scope.workspaceId ?? null}
            onClose={() => setIsCommandPaletteOpen(false)}
          />
        </Suspense>
      )}

      <PromptDialog
        key={`extract-${turnIntoExtract.dialog.nodeId ?? "none"}`}
        open={turnIntoExtract.dialog.open}
        onClose={turnIntoExtract.dialog.onClose}
        onSubmit={turnIntoExtract.dialog.onSubmit}
        title="Turn into extract"
        message="The step keeps its element and saves what it shows (a field's value, or the element's text) into a workflow variable. Later steps read it as {{variables.NAME}}."
        defaultValue={turnIntoExtract.dialog.defaultValue}
        placeholder="orderNumber"
        submitLabel="Turn into extract"
        icon={Download}
      />

      <MakeStepVariableDialog
        key={`variable-${makeStepVariable.dialog.nodeId ?? "none"}`}
        open={makeStepVariable.dialog.open}
        node={makeStepVariable.dialog.node}
        nodes={makeStepVariable.dialog.nodes}
        variables={makeStepVariable.dialog.variables}
        onClose={makeStepVariable.dialog.onClose}
        onSubmit={makeStepVariable.dialog.onSubmit}
      />

      {/* Keyed by node id so each open re-mounts with that node's label
          prefilled — PromptDialog seeds its input from `defaultValue` once. */}
      <PromptDialog
        key={`preset-${presetSource?.id ?? "none"}`}
        open={presetSource !== null}
        onClose={() => setPresetSource(null)}
        onSubmit={handleSavePreset}
        title="Save as preset"
        message="Adds this node's configuration to the workspace preset library, ready to drag onto any canvas."
        placeholder="e.g. Standard auth headers"
        defaultValue={String(presetSource?.data.label ?? "")}
        submitLabel="Save preset"
      />

      {modalNode && (
        <Suspense fallback={null}>
          <BrowserStepRepairContext.Provider value={browserStepRepair}>
            <NodeModal
              open={true}
              node={{
                ...modalNode,
                type: modalNode.type as
                  | "http-request"
                  | "sse"
                  | "websocket"
                  | "grpc"
                  | "browser"
                  | "assertion"
                  | "delay"
                  | "merge"
                  | "start"
                  | "end"
                  | "workflow",
                data: {
                  ...modalNode.data,
                  label: String(modalNode.data.label || ""),
                  config:
                    (modalNode.data.config as Record<string, unknown>) || {},
                },
              }}
              onClose={handleNodeEditorClose}
              steps={nodeEditorSteps}
              onSave={(node) =>
                handleModalSave(node as Node<WorkflowCanvasNodeData>)
              }
              onSaveWorkflow={() => void saveWorkflow(false)}
              workspaceId={scope.workspaceId ?? ""}
              currentWorkflowId={workflowId ?? ""}
              getNodeOutput={getNodeOutput}
              onShowInAnswer={showInAnswer}
              getNodeLabel={getNodeLabel}
            />
          </BrowserStepRepairContext.Provider>
        </Suspense>
      )}

      <WorkflowBrowserDialog
        open={showBrowserDialog}
        settings={workflowBrowser}
        onClose={() => setShowBrowserDialog(false)}
        onApply={(settings) => setBrowser(settings)}
      />

      <MoveToProjectDialog
        open={showMoveToProject}
        workflowName={workflow?.name ?? ""}
        workspaceId={scope.workspaceId ?? ""}
        currentProjectId={workflow?.collectionId ?? null}
        onClose={() => setShowMoveToProject(false)}
        onConfirm={async (projectId) => {
          if (!scope.workspaceId || !workflowId) return;
          try {
            await moveWorkflowToProject(scope.workspaceId, workflowId, projectId);
            useSidebarStore.getState().signalWorkflowsRefresh();
          } catch {
            toast.error("Failed to move workflow");
          } finally {
            setShowMoveToProject(false);
          }
        }}
      />

      <LoadRunDialog
        isOpen={showLoadDialog}
        onClose={() => setShowLoadDialog(false)}
        onStart={(request) => void runWorkflowLoad(request)}
      />
      {showVersionHistory && scope.workspaceId && workflowId && (
        <Suspense fallback={null}>
          <VersionHistoryDialog
            workspaceId={scope.workspaceId}
            workflowId={workflowId}
            onClose={() => setShowVersionHistory(false)}
            onRestore={restoreRevision}
          />
        </Suspense>
      )}

      {showImportToNodes && (
        <Suspense fallback={null}>
          <ImportToNodesPanel
            isOpen={showImportToNodes}
            onClose={() => setShowImportToNodes(false)}
            workflowId={workflowId ?? ""}
            onTemplatesSaved={handleTemplatesSaved}
          />
        </Suspense>
      )}

      {showJsonEditor && (
        <Suspense fallback={null}>
          <WorkflowJsonEditor
            open={true}
            workspaceId={scope.workspaceId}
            workflowId={workflowId}
            workflowJson={workflowJsonMemo as unknown as Record<string, unknown>}
            onApply={handleJsonApply}
            onClose={() => {
              setShowJsonEditor(false);
            }}
          />
        </Suspense>
      )}
    </main>
  );
}

export default WorkflowCanvas;
