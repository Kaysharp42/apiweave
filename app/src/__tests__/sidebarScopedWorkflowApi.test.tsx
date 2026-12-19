import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { Sidebar } from "../components/layout/Sidebar";
import useSidebarStore from "../stores/SidebarStore";
import useTabStore from "../stores/TabStore";
import useCanvasSurfaceStore from "../stores/CanvasSurfaceStore";
import type {
  ConfirmDialogProps,
  PromptDialogProps,
  ScopeContext,
  Workflow,
  WorkflowListItem,
  WorkflowListProps,
} from "../types";
import { toWorkflowListItem } from "../utils/toWorkflowListItem";
type TestIpcBridge = NonNullable<Window["__APIWEAVE_IPC__"]>;

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  useScopeContext: vi.fn<() => ScopeContext>(),
}));

vi.mock("react-router", () => ({
  useNavigate: () => mocks.navigate,
}));

vi.mock("sonner", () => ({
  toast: {
    error: mocks.toastError,
    success: mocks.toastSuccess,
  },
}));

vi.mock("../hooks/useScopeContext", () => ({
  useScopeContext: () => mocks.useScopeContext(),
}));

vi.mock("../components/layout/SidebarHeader", () => ({
  SidebarHeader: ({ onCreateNew }: { onCreateNew: () => void }) => (
    <button type="button" onClick={onCreateNew}>
      new workflow
    </button>
  ),
}));

// The nav is not part of the workflow-scoping behaviour asserted here.
vi.mock("../components/layout/SidebarNav", () => ({
  SidebarNav: () => null,
}));

// The footer reads the workspace context, the git bridge and the theme. None
// of it is part of the workflow-scoping behaviour asserted here.
vi.mock("../components/layout/SidebarFooter", () => ({
  SidebarFooter: () => null,
}));

vi.mock("../components/layout/sidebar/WorkflowList", () => ({
  WorkflowList: (props: WorkflowListProps) => {
    const workflow: WorkflowListItem = {
      workflowId: "wf-open",
      workspaceId: "ws-personal",
      name: "Open Me",
      description: null,
      collectionId: null,
      selectedEnvironmentId: null,
      rev: 0,
      nodeCount: 0,
      callTargetIds: [],
    };

    return (
      <div>
        <button type="button" onClick={props.onCreateWorkflow}>
          show create workflow
        </button>
        <button type="button" onClick={() => props.onWorkflowClick(workflow)}>
          open workflow
        </button>
        <button
          type="button"
          onClick={() => props.onDeleteWorkflow("wf-delete", "Delete Me")}
        >
          queue delete workflow
        </button>
        <button
          type="button"
          onClick={() => void props.onDuplicateWorkflow(workflow)}
        >
          duplicate workflow
        </button>
      </div>
    );
  },
}));

vi.mock("../components/layout/sidebar/ProjectList", () => ({
  ProjectList: () => null,
}));

vi.mock("../components/layout/sidebar/SettingsContent", () => ({
  SettingsContent: () => null,
}));

vi.mock("../components/CollectionManager", () => ({ default: () => null }));
vi.mock("../components/WorkflowExportImport", () => ({ default: () => null }));
vi.mock("../components/CollectionExportImport", () => ({
  default: () => null,
}));

vi.mock("../components/molecules/PromptDialog", () => ({
  PromptDialog: ({ open, onSubmit }: PromptDialogProps) =>
    open ? (
      <button type="button" onClick={() => onSubmit("Scoped Smoke")}>
        submit workflow prompt
      </button>
    ) : null,
}));

vi.mock("../components/molecules/ConfirmDialog", () => ({
  ConfirmDialog: ({ open, onConfirm, title }: ConfirmDialogProps) =>
    open ? (
      <button type="button" onClick={onConfirm}>
        confirm {title}
      </button>
    ) : null,
}));

function makeWorkflow(workflowId: string, name: string): Workflow {
  return {
    workflowId,
    workspaceId: "ws-personal",
    name,
    nodes: [],
    edges: [],
    variables: {},
    tags: [],
    nodeTemplates: [],
    rev: 0,
    createdAt: "2026-06-18T00:00:00Z",
    updatedAt: "2026-06-18T00:00:00Z",
  };
}

function scopeContext(
  workspaceId: string | null,
  isReady: boolean,
): ScopeContext {
  return {
    workspaceId,
    workspaceSlug: workspaceId ? "personal" : null,
    orgId: null,
    orgSlug: null,
    isReady,
  };
}

function resetStores(): void {
  useSidebarStore.setState({
    workflows: [],
    projects: [],
    isRefreshing: false,
    searchQuery: "",
    workflowVersion: 0,
    projectVersion: 0,
    activeWorkspaceId: null,
  });
  useTabStore.setState({ tabs: [], activeTabIdByWorkspace: {} });
  useCanvasSurfaceStore.setState({ isCovered: false });
}

function installBridge(
  duplicateResult: Awaited<ReturnType<TestIpcBridge["invoke"]>> = {
    ok: true,
    data: makeWorkflow("wf-copy", "Open Me (copy)"),
  },
): ReturnType<typeof vi.fn<TestIpcBridge["invoke"]>> {
  const workflow = makeWorkflow("wf-created", "Scoped Smoke");
  const invoke = vi.fn<TestIpcBridge["invoke"]>(async (domain, action) => {
    const key = `${domain}.${action}`;
    if (key === "workflows.get")
      return { ok: true, data: makeWorkflow("wf-open", "Open Me") };
    if (key === "workflows.create") return { ok: true, data: workflow };
    if (key === "workflows.listItems")
      return { ok: true, data: { items: [toWorkflowListItem(workflow)], total: 1 } };
    if (key === "workflows.delete") return { ok: true, data: null };
    if (key === "workflows.duplicate") return duplicateResult;
    return { ok: true, data: { items: [], total: 0 } };
  });
  vi.stubGlobal("__APIWEAVE_IPC__", {
    invoke,
    onRunProgress: () => () => undefined,
  });
  return invoke;
}

describe("sidebar workflow IPC calls", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetStores();
    mocks.useScopeContext.mockReturnValue(scopeContext("ws-1", true));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("lists the active workspace's workflows", async () => {
    const invoke = installBridge();
    useSidebarStore.setState({ activeWorkspaceId: "ws-1" });

    await useSidebarStore.getState().fetchWorkflows();

    expect(invoke).toHaveBeenCalledWith("workflows", "listItems", {
      workspaceId: "ws-1",
      includeAttached: false,
    });
    expect(useSidebarStore.getState().workflows.map((w) => w.workflowId)).toEqual([
      "wf-created",
    ]);
  });

  it("does not create workflows when workspace context is missing", async () => {
    mocks.useScopeContext.mockReturnValue(scopeContext(null, false));
    const invoke = installBridge();

    await useSidebarStore.getState().fetchWorkflows();

    render(
      <Sidebar
        collapsed={false}
        onToggleCollapsed={() => undefined}
        onRevealSection={() => undefined}
      />,
    );
    fireEvent.click(screen.getByText("show create workflow"));
    fireEvent.click(screen.getByText("submit workflow prompt"));

    expect(invoke).not.toHaveBeenCalledWith(
      "workflows",
      "create",
      expect.anything(),
    );
    expect(mocks.toastError).toHaveBeenCalledWith(
      "Workspace context is still loading. Please retry once a workspace is selected.",
    );
    expect(mocks.navigate).not.toHaveBeenCalledWith("/");
  });

  it("creates and opens workflows in the scoped workspace", async () => {
    const invoke = installBridge();

    render(
      <Sidebar
        collapsed={false}
        onToggleCollapsed={() => undefined}
        onRevealSection={() => undefined}
      />,
    );
    fireEvent.click(screen.getByText("show create workflow"));
    fireEvent.click(screen.getByText("submit workflow prompt"));
    fireEvent.click(screen.getByText("open workflow"));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith(
        "workflows",
        "create",
        expect.objectContaining({ workspaceId: "ws-1", name: "Scoped Smoke" }),
      );
      expect(invoke).toHaveBeenCalledWith("workflows", "get", {
        workspaceId: "ws-1",
        workflowId: "wf-open",
      });
    });
  });

  it("leaves a page covering the canvas when a workflow is opened", async () => {
    installBridge();
    // A project's page (or Settings) is over the canvas.
    useCanvasSurfaceStore.setState({ isCovered: true });

    render(
      <Sidebar
        collapsed={false}
        onToggleCollapsed={() => undefined}
        onRevealSection={() => undefined}
      />,
    );
    fireEvent.click(screen.getByText("open workflow"));

    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith("/personal/personal/workflows"),
    );
    expect(useTabStore.getState().activeTabIdByWorkspace["ws-personal"]).toBe(
      "wf-open",
    );
  });

  it("stays on the canvas when nothing covers it", async () => {
    installBridge();

    render(
      <Sidebar
        collapsed={false}
        onToggleCollapsed={() => undefined}
        onRevealSection={() => undefined}
      />,
    );
    fireEvent.click(screen.getByText("open workflow"));

    await waitFor(() =>
      expect(useTabStore.getState().tabs.map((tab) => tab.workflowId)).toEqual([
        "wf-open",
      ]),
    );
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it("duplicates a workflow in the scoped workspace and opens the copy", async () => {
    const invoke = installBridge();

    render(
      <Sidebar
        collapsed={false}
        onToggleCollapsed={() => undefined}
        onRevealSection={() => undefined}
      />,
    );
    fireEvent.click(screen.getByText("duplicate workflow"));

    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("workflows", "duplicate", {
        workspaceId: "ws-1",
        workflowId: "wf-open",
      }),
    );
    // Opened the way a created workflow is: the copy gets a tab of its own.
    await waitFor(() =>
      expect(useTabStore.getState().tabs.map((tab) => tab.workflowId)).toEqual([
        "wf-copy",
      ]),
    );
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      'Duplicated as "Open Me (copy)"',
    );
  });

  it("reports a failed duplicate and opens nothing", async () => {
    installBridge({
      ok: false,
      error: { code: "not_found", message: "workflow wf-open not found" },
    });

    render(
      <Sidebar
        collapsed={false}
        onToggleCollapsed={() => undefined}
        onRevealSection={() => undefined}
      />,
    );
    fireEvent.click(screen.getByText("duplicate workflow"));

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith("workflow wf-open not found"),
    );
    expect(useTabStore.getState().tabs).toEqual([]);
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
  });

  it("does not duplicate before a workspace is selected", async () => {
    mocks.useScopeContext.mockReturnValue(scopeContext(null, false));
    const invoke = installBridge();

    render(
      <Sidebar
        collapsed={false}
        onToggleCollapsed={() => undefined}
        onRevealSection={() => undefined}
      />,
    );
    fireEvent.click(screen.getByText("duplicate workflow"));

    expect(invoke).not.toHaveBeenCalledWith(
      "workflows",
      "duplicate",
      expect.anything(),
    );
    expect(mocks.toastError).toHaveBeenCalledWith(
      "Select a workspace before duplicating workflows.",
    );
  });

  it("deletes workflows in the scoped workspace", async () => {
    const invoke = installBridge();

    render(
      <Sidebar
        collapsed={false}
        onToggleCollapsed={() => undefined}
        onRevealSection={() => undefined}
      />,
    );
    fireEvent.click(screen.getByText("queue delete workflow"));
    fireEvent.click(await screen.findByText(/^confirm/));

    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("workflows", "delete", {
        workspaceId: "ws-1",
        workflowId: "wf-delete",
      }),
    );
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      "Workflow deleted permanently",
    );
  });
});
