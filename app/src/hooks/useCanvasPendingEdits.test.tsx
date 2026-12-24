import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Node } from "@xyflow/react";
import type { Workflow } from "@shared/types/Workflow";
import { workflowToCanvas } from "../adapters/workflowCanvas";
import useTabStore from "../stores/TabStore";
import usePendingEditsStore, {
  confirmCloseAll,
  confirmCloseTabs,
} from "../stores/PendingEditsStore";
import type { WorkflowCanvasNodeData } from "../types/WorkflowCanvasNodeData";
import useCanvasPendingEdits from "./useCanvasPendingEdits";
import { toast } from "sonner";
import { useHydration } from "./useHydration";
import { apiweave, IpcError } from "../utils/apiweaveClient";

const updateMock = vi.spyOn(apiweave.workflows, "update");

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

function makeWorkflow(overrides: Partial<Workflow> = {}): Workflow {
  return {
    workflowId: "wf1",
    workspaceId: "ws1",
    name: "Orders",
    nodes: [
      {
        nodeId: "n1",
        type: "http-request",
        label: "Saved label",
        position: { x: 0, y: 0 },
        config: {},
      },
    ],
    edges: [],
    variables: {},
    selectedEnvironmentId: null,
    tags: [],
    nodeTemplates: [],
    rev: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as Workflow;
}

const tab = () => useTabStore.getState().tabs.find((t) => t.id === "wf1");

/** Mounts the hook for wf1 over a canvas showing `saved` with one edit made. */
function mountEditedCanvas(
  saved: Workflow,
  edit: boolean,
  label = "Edited label",
) {
  const canvas = workflowToCanvas(saved);
  const nodes = edit
    ? canvas.nodes.map((n) => ({
        ...n,
        data: { ...n.data, label },
      }))
    : canvas.nodes;
  return renderHook(() =>
    useCanvasPendingEdits({
      workflowId: "wf1",
      isHydrated: true,
      flush: () => Promise.resolve(),
      save: () => Promise.resolve(),
      hold: () => Promise.resolve(() => undefined),
      settled: async () => undefined,
      show: () => undefined,
      readCanvas: () => ({
        nodes,
        edges: canvas.edges,
        variables: edit ? { token: "abc" } : {},
        browser: canvas.browser,
        canvasLayout: null,
      }),
    }),
  );
}

describe("useCanvasPendingEdits", () => {
  beforeEach(() => {
    useTabStore.setState({ tabs: [], activeTabIdByWorkspace: {} });
    useTabStore.getState().openTab(makeWorkflow());
    updateMock.mockReset();
  });
  afterEach(() => usePendingEditsStore.getState().answer("cancel"));

  it("keeps unsaved edits across a tab switch and restores them on return", () => {
    // Auto-save off: nothing flushes, so the unmount is the only chance.
    mountEditedCanvas(makeWorkflow(), true).unmount();

    expect(tab()?.isDirty).toBe(true);
    const draft = tab()?.draft;
    expect(draft?.nodes[0]?.label).toBe("Edited label");
    expect(draft?.variables).toEqual({ token: "abc" });

    // Back on the tab: the canvas hydrates from the draft, not the saved row.
    const state: { nodes: Node<WorkflowCanvasNodeData>[] } = { nodes: [] };
    renderHook(() =>
      useHydration({
        workflow: tab()?.draft ?? tab()?.workflow,
        nodes: [],
        edges: [],
        setNodes: (next) => {
          state.nodes = typeof next === "function" ? next(state.nodes) : next;
        },
        setEdges: () => {},
      }),
    );
    expect(state.nodes[0]?.data.label).toBe("Edited label");
  });

  it("leaves no draft when the canvas matched the saved workflow", () => {
    useTabStore.getState().stashDraft("wf1", makeWorkflow({ name: "stale" }));
    mountEditedCanvas(makeWorkflow(), false).unmount();
    expect(tab()?.draft).toBeUndefined();
    expect(tab()?.isDirty).toBe(false);
  });

  it("asks about a dirty inactive tab on quit, and Save writes its draft", async () => {
    mountEditedCanvas(makeWorkflow(), true).unmount();
    const echoed = { ...tab()!.draft!, rev: 2 };
    updateMock.mockResolvedValue(echoed);

    const quitting = confirmCloseAll();
    await vi.waitFor(() =>
      expect(usePendingEditsStore.getState().promptFor).toBe("Orders"),
    );
    usePendingEditsStore.getState().answer("save");

    expect(await quitting).toBe(true);
    const [workspaceId, workflowId, body] = updateMock.mock.calls[0]!;
    expect([workspaceId, workflowId]).toEqual(["ws1", "wf1"]);
    expect(body.nodes?.[0]?.label).toBe("Edited label");
    // Saved against the revision the draft was cut from.
    expect(body.expectedRevision).toBe(1);
    expect(tab()?.draft).toBeUndefined();
    expect(tab()?.workflow?.rev).toBe(2);
    // A save that landed is the only thing that may claim "Saved".
    expect(tab()?.isDirty).toBe(false);
  });

  it("keeps the newer edits when the tab is re-opened and edited while its draft saves", async () => {
    mountEditedCanvas(makeWorkflow(), true).unmount();
    const draft = tab()!.draft!;
    const saved = { ...draft, rev: 2 };
    let finishUpdate!: (workflow: Workflow) => void;
    updateMock.mockReturnValue(
      new Promise<Workflow>((resolve) => {
        finishUpdate = resolve;
      }),
    );

    const closing = confirmCloseTabs(["wf1"]);
    await vi.waitFor(() =>
      expect(usePendingEditsStore.getState().promptFor).toBe("Orders"),
    );
    usePendingEditsStore.getState().answer("save");

    // The user comes back to the tab and edits it while the write is in flight.
    const reopened = mountEditedCanvas(draft, true, "Edited again");

    await act(async () => {
      finishUpdate(saved);
      await closing;
    });

    // This save wrote the earlier draft, not this edit: the tab keeps both its
    // dirty mark and the newer work, and the close does not claim they are saved.
    expect(await closing).toBe(false);
    expect(tab()?.isDirty).toBe(true);
    expect(tab()?.draft).toBeDefined();
    expect(updateMock).toHaveBeenCalledTimes(1);
    reopened.unmount();
  });

  it("keeps the new name and the edits when a rename follows the draft's base", async () => {
    mountEditedCanvas(makeWorkflow(), true).unmount();
    useTabStore.getState().updateTabWorkflow(
      "wf1",
      makeWorkflow({ name: "Orders renamed", rev: 2 }),
    );
    expect(tab()!.workflow!.rev).toBe(2);
    expect(tab()!.workflow!.name).toBe("Orders renamed");
    expect(tab()!.draft!.rev).toBe(2);
    expect(tab()!.draft!.name).toBe("Orders renamed");
    expect(tab()!.draft!.nodes[0]!.label).toBe("Edited label");

    updateMock.mockImplementation(async (_workspaceId, _workflowId, body) => {
      expect(body.expectedRevision).toBe(2);
      return {
        ...makeWorkflow({ name: "Orders renamed", rev: 3 }),
        nodes: body.nodes!,
        edges: body.edges!,
        variables: body.variables!,
      };
    });

    const closing = confirmCloseTabs(["wf1"]);
    await vi.waitFor(() =>
      expect(usePendingEditsStore.getState().promptFor).toBe("Orders renamed"),
    );
    usePendingEditsStore.getState().answer("save");

    expect(await closing).toBe(true);
    const [, , body] = updateMock.mock.calls[0]!;
    expect(body.nodes![0]!.label).toBe("Edited label");
    expect(tab()!.workflow!.name).toBe("Orders renamed");
    expect(tab()!.workflow!.variables).toEqual({ token: "abc" });
    expect(tab()!.isDirty).toBe(false);
    expect(vi.mocked(toast.error)).not.toHaveBeenCalled();
  });

  it("keeps the old base when a rename returns somebody else's newer content", async () => {
    mountEditedCanvas(makeWorkflow(), true).unmount();
    // An agent saved rev2 with a changed variable; the rename lands on top.
    useTabStore.getState().updateTabWorkflow(
      "wf1",
      makeWorkflow({
        name: "Orders renamed",
        rev: 3,
        variables: { fromAgent: "1" },
      }),
    );
    expect(tab()!.workflow!.rev).toBe(1);
    expect(tab()!.workflow!.name).toBe("Orders");
    expect(tab()!.draft!.rev).toBe(1);
    expect(tab()!.draft!.name).toBe("Orders");
    expect(tab()!.draft!.nodes[0]!.label).toBe("Edited label");

    updateMock.mockRejectedValue(
      new IpcError("conflict", "workflow revision is stale"),
    );

    const closing = confirmCloseTabs(["wf1"]);
    await vi.waitFor(() =>
      expect(usePendingEditsStore.getState().promptFor).toBe("Orders renamed"),
    );
    usePendingEditsStore.getState().answer("save");

    expect(await closing).toBe(false);
    const [, , body] = updateMock.mock.calls[0]!;
    expect(body.expectedRevision).toBe(1);
    expect(vi.mocked(toast.error)).toHaveBeenCalledWith(
      expect.stringContaining("changed elsewhere"),
      expect.anything(),
    );
    expect(tab()!.draft!.nodes[0]!.label).toBe("Edited label");
  });

  it("still reports a conflict when a rename to the same name returns an agent's newer version", async () => {
    mountEditedCanvas(makeWorkflow(), true).unmount();
    // Pressing Enter on the prefilled name writes nothing; the server answers
    // with the agent's newer rev2 and its changed variable.
    useTabStore.getState().updateTabWorkflow(
      "wf1",
      makeWorkflow({ rev: 2, variables: { fromAgent: "1" } }),
    );

    updateMock.mockImplementation(async (_workspaceId, _workflowId, body) => {
      if (body.expectedRevision !== 2) {
        throw new IpcError("conflict", "workflow revision is stale");
      }
      return {
        ...makeWorkflow({ rev: 3 }),
        nodes: body.nodes!,
        edges: body.edges!,
        variables: body.variables!,
      };
    });

    const closing = confirmCloseTabs(["wf1"]);
    await vi.waitFor(() =>
      expect(usePendingEditsStore.getState().promptFor).toBe("Orders"),
    );
    usePendingEditsStore.getState().answer("save");

    expect(await closing).toBe(false);
    const [, , body] = updateMock.mock.calls[0]!;
    expect(body.expectedRevision).toBe(1);
    expect(vi.mocked(toast.error)).toHaveBeenCalledWith(
      expect.stringContaining("changed elsewhere"),
      expect.anything(),
    );
    expect(tab()!.draft!.nodes[0]!.label).toBe("Edited label");
  });

  it("takes a moved workspace's copy as the base and saves the draft without a conflict", async () => {
    mountEditedCanvas(makeWorkflow(), true).unmount();
    const moved = makeWorkflow({ workspaceId: "ws2", rev: 3 });
    useTabStore.getState().openTab(moved);
    expect(tab()!.workspaceId).toBe("ws2");
    expect(tab()!.workflow!.rev).toBe(3);
    expect(tab()!.draft!.rev).toBe(3);
    expect(tab()!.draft!.workspaceId).toBe("ws2");
    expect(tab()!.draft!.nodes[0]!.label).toBe("Edited label");

    updateMock.mockImplementation(async (workspaceId, _workflowId, body) => {
      if (workspaceId !== "ws2" || body.expectedRevision !== 3) {
        throw new IpcError("conflict", "workflow revision is stale");
      }
      return {
        ...moved,
        rev: 4,
        nodes: body.nodes!,
        edges: body.edges!,
        variables: body.variables!,
      };
    });

    const closing = confirmCloseTabs(["wf1"]);
    await vi.waitFor(() =>
      expect(usePendingEditsStore.getState().promptFor).toBe("Orders"),
    );
    usePendingEditsStore.getState().answer("save");

    expect(await closing).toBe(true);
    const [, , body] = updateMock.mock.calls[0]!;
    expect(body.nodes![0]!.label).toBe("Edited label");
    expect(tab()!.workflow!.rev).toBe(4);
    expect(tab()!.workflow!.workspaceId).toBe("ws2");
    expect(tab()!.workflow!.variables).toEqual({ token: "abc" });
    expect(tab()!.isDirty).toBe(false);
    expect(vi.mocked(toast.error)).not.toHaveBeenCalled();
  });

  it("keeps the draft when the workflow changed elsewhere since it was cut", async () => {
    mountEditedCanvas(makeWorkflow(), true).unmount();
    updateMock.mockRejectedValue(
      new IpcError("conflict", "workflow revision is stale"),
    );

    const closing = confirmCloseTabs(["wf1"]);
    await vi.waitFor(() =>
      expect(usePendingEditsStore.getState().promptFor).toBe("Orders"),
    );
    usePendingEditsStore.getState().answer("save");

    expect(await closing).toBe(false);
    expect(tab()?.draft?.nodes[0]?.label).toBe("Edited label");
    expect(vi.mocked(toast.error)).toHaveBeenCalledWith(
      expect.stringContaining("changed elsewhere"),
      expect.anything(),
    );
  });

  it("keeps the tab open when its draft's save fails", async () => {
    mountEditedCanvas(makeWorkflow(), true).unmount();
    updateMock.mockRejectedValue(new IpcError("validation", "nope"));

    const closing = confirmCloseTabs(["wf1"]);
    await vi.waitFor(() =>
      expect(usePendingEditsStore.getState().promptFor).toBe("Orders"),
    );
    usePendingEditsStore.getState().answer("save");

    expect(await closing).toBe(false);
    expect(tab()?.draft).toBeDefined();
  });

  it("Cancel on a dirty inactive tab stops the quit", async () => {
    mountEditedCanvas(makeWorkflow(), true).unmount();
    const quitting = confirmCloseAll();
    await vi.waitFor(() =>
      expect(usePendingEditsStore.getState().promptFor).toBe("Orders"),
    );
    usePendingEditsStore.getState().answer("cancel");
    expect(await quitting).toBe(false);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("stashes nothing for a tab that was closed", () => {
    const hook = mountEditedCanvas(makeWorkflow(), true);
    useTabStore.getState().closeTab("wf1");
    hook.unmount();
    expect(useTabStore.getState().tabs).toHaveLength(0);
  });
});
