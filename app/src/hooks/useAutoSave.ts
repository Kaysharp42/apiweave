import { useCallback, useEffect, useMemo, useRef } from "react";
import type { WorkflowBrowserSettings } from "@shared/types/WorkflowBrowserSettings";
import useTabStore from "../stores/TabStore";
import type { CanvasLayout } from "@shared/types/CanvasLayout";

interface UseAutoSaveParams {
  workflowId: string | undefined;
  autoSaveEnabled: boolean;
  isHydrated?: boolean;
  /** Changes when a server snapshot replaces the live canvas. */
  resetSnapshotKey?: number;
  nodes: unknown[];
  edges: unknown[];
  workflowVariables: Record<string, unknown>;
  workflowBrowser: WorkflowBrowserSettings;
  /**
   * The environment the run will use. `sendSave` persists it on the workflow,
   * so picking another one is an unsaved edit like any other — it is not
   * written anywhere else.
   */
  selectedEnvironment: string | null;
  canvasLayout: CanvasLayout | null;
  saveWorkflow: (silent: boolean) => Promise<unknown>;
}

interface Snapshot {
  nodes: string | null;
  edges: string | null;
  vars: Record<string, unknown> | null;
  env: string | null;
  browser: string | null;
  layout: CanvasLayout | null;
}

/** A snapshot holding nothing yet: the canvas has not shown a workflow. */
function isUnset(snapshot: Snapshot): boolean {
  return (
    snapshot.nodes === null &&
    snapshot.edges === null &&
    snapshot.vars === null
  );
}

/** The same content, by the signatures a save writes. */
function isSameSnapshot(left: Snapshot, right: Snapshot): boolean {
  return (
    left.nodes === right.nodes &&
    left.edges === right.edges &&
    left.vars === right.vars &&
    left.env === right.env &&
    left.browser === right.browser &&
    left.layout === right.layout
  );
}

// Stable numeric id per node `config` object, by reference. Config edits
// always replace the object, so its id answers "did the stored config change?"
// without walking it on every drag frame.
const configIdMap = new WeakMap<object, number>();
let nextConfigId = 0;

function configId(config: object | undefined): number {
  if (!config) return -1;
  const existing = configIdMap.get(config);
  if (existing !== undefined) return existing;
  const id = nextConfigId++;
  configIdMap.set(config, id);
  return id;
}

export default function useAutoSave({
  workflowId,
  autoSaveEnabled,
  isHydrated = true,
  resetSnapshotKey = 0,
  nodes,
  edges,
  workflowVariables,
  workflowBrowser,
  selectedEnvironment,
  canvasLayout,
  saveWorkflow,
}: UseAutoSaveParams): () => Promise<void> {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // What the scheduled save will write, so a flush can advance the baseline.
  const pendingSnapshotRef = useRef<Snapshot | null>(null);
  const inFlightRef = useRef<Promise<void>>(Promise.resolve());
  // Latest closure: a flush on unmount must save the latest canvas, not the
  // one captured when the timer was scheduled.
  const saveRef = useRef(saveWorkflow);
  saveRef.current = saveWorkflow;
  const lastSnapshotRef = useRef<Snapshot>({
    nodes: null,
    edges: null,
    vars: null,
    env: null,
    browser: null,
    layout: null,
  });
  /**
   * The signature the previous tracked render showed. Compared with the current
   * one to tell an edit from a render that only changed a dependency, so a save
   * landing (or auto-save being suspended) is never mistaken for one.
   */
  const previousSnapshotRef = useRef<Snapshot | null>(null);

  // Signatures cover exactly what a save writes (`canvasToWorkflow`), and
  // nothing the canvas derives for display — branch counts, run status, edge
  // appearance. A derived write after a snapshot lands would otherwise read as
  // an edit and save, moving `rev` under every agent that read it.
  const nodesSig = useMemo(() => {
    const parts: string[] = [];
    for (const n of nodes) {
      const node = n as {
        id?: string;
        type?: string;
        parentId?: string;
        // Explicit attributes only: React Flow writes them on a resize, and
        // keeps its own measurements in `measured`.
        width?: number;
        height?: number;
        data?: { label?: unknown; config?: object };
        position?: { x?: number; y?: number };
      };
      parts.push(
        JSON.stringify([
          node.id ?? "?",
          node.type ?? "",
          node.parentId ?? "",
          typeof node.data?.label === "string" ? node.data.label : null,
          configId(node.data?.config),
          node.position?.x ?? 0,
          node.position?.y ?? 0,
          node.width ?? null,
          node.height ?? null,
        ]),
      );
    }
    return parts.join("|");
  }, [nodes]);

  const edgesSig = useMemo(() => {
    const parts: string[] = [];
    for (const e of edges) {
      const edge = e as {
        id?: string;
        source?: string;
        target?: string;
        sourceHandle?: string | null;
        targetHandle?: string | null;
        label?: unknown;
        data?: { label?: unknown };
      };
      parts.push(
        JSON.stringify([
          edge.id ?? "?",
          edge.source ?? "?",
          edge.target ?? "?",
          edge.sourceHandle ?? null,
          edge.targetHandle ?? null,
          typeof edge.label === "string" ? edge.label : null,
          typeof edge.data?.label === "string" ? edge.data.label : null,
        ]),
      );
    }
    return parts.join("|");
  }, [edges]);

  const browserSig = useMemo(
    () => JSON.stringify(workflowBrowser),
    [workflowBrowser],
  );

  const currentSnapshotRef = useRef<Snapshot>({
    nodes: nodesSig,
    edges: edgesSig,
    vars: workflowVariables,
    env: selectedEnvironment,
    layout: canvasLayout,
    browser: browserSig,
  });
  currentSnapshotRef.current = {
    nodes: nodesSig,
    edges: edgesSig,
    vars: workflowVariables,
    env: selectedEnvironment,
    layout: canvasLayout,
    browser: browserSig,
  };

  useEffect(() => {
    // The reset is for snapshots the canvas adopts from the server — live
    // updates (e.g. MCP writes) and re-hydrations. On the very first mount
    // lastSnapshot is null and will be initialized by the autosave effect once
    // hydration completes — overwriting null with the pre-hydration empty
    // snapshot would make the first real hydration look like a dirty edit and
    // fire an immediate autosave.
    if (isUnset(lastSnapshotRef.current)) return;
    lastSnapshotRef.current = currentSnapshotRef.current;
    // A snapshot that replaces the canvas is not an edit: the next comparison
    // must start from the graph it put on screen, or applying it would mark the
    // tab dirty over content that came from the server.
    previousSnapshotRef.current = currentSnapshotRef.current;
  }, [resetSnapshotKey]);

  /**
   * Sends the debounced save now instead of when its timer fires, and resolves
   * once the latest auto-save (this one or one already in flight) settles. A
   * no-op when nothing is pending, so it never adds a save of its own.
   */
  const flush = useCallback((): Promise<void> => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
      if (pendingSnapshotRef.current) {
        lastSnapshotRef.current = pendingSnapshotRef.current;
      }
      inFlightRef.current = saveRef.current(true).then(() => undefined);
    }
    return inFlightRef.current;
  }, []);

  useEffect(() => {
    // A dependency changed: drop the scheduled save without sending it. It is
    // rescheduled below if the canvas is still ahead of the last save; if
    // auto-save was just disabled (e.g. a run started) it stays dropped, and
    // the snapshot stays at the last-saved state so re-enabling reschedules
    // it instead of short-circuiting on the equality check.
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    if (!workflowId || !isHydrated) return;

    const current = currentSnapshotRef.current;
    const previous = previousSnapshotRef.current;
    previousSnapshotRef.current = current;

    if (previous === null) {
      // The first snapshot the canvas shows is the baseline, not an edit: the
      // seed graph it replaced was never a saved workflow.
      lastSnapshotRef.current = current;
      return;
    }

    // An edit is an edit whether or not auto-save will write it. The tab's
    // unsaved flag drives the tab's dirty dot, the window title and the status
    // bar; all three would state something false if the mark waited for
    // auto-save to be on. Auto-save off only means the debounced save below is
    // not scheduled.
    if (!isSameSnapshot(previous, current)) {
      useTabStore.getState().markDirty(workflowId);
    }

    if (!autoSaveEnabled) return;

    if (isSameSnapshot(lastSnapshotRef.current, current)) {
      return;
    }

    pendingSnapshotRef.current = current;
    timerRef.current = setTimeout(() => void flush(), 700);
  }, [
    nodesSig,
    edgesSig,
    workflowVariables,
    browserSig,
    selectedEnvironment,
    canvasLayout,
    autoSaveEnabled,
    workflowId,
    isHydrated,
    flush,
  ]);

  // Unmount (tab switch, tab close, workspace switch) sends a pending save
  // rather than dropping it — the canvas state it would have written is gone
  // with the component.
  useEffect(() => () => void flush(), [flush]);

  return flush;
}
