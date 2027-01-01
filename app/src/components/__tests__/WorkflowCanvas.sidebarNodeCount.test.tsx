import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Toaster } from "sonner";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Workflow } from "@shared/types/Workflow";
import WorkflowCanvas from "../WorkflowCanvas";
import { Sidebar } from "../layout/Sidebar";
import { AppContext } from "../../contexts/AppContext";
import { PaletteProvider } from "../../contexts/PaletteContext";
import { WorkflowProvider } from "../../contexts/WorkflowContext";
import useTabStore from "../../stores/TabStore";
import useSidebarStore from "../../stores/SidebarStore";
import useNavigationStore from "../../stores/NavigationStore";
import { toWorkflowListItem } from "../../utils/toWorkflowListItem";

vi.mock("../../hooks/useScopeContext", () => ({
  useScopeContext: () => ({
    workspaceId: "ws1",
    workspaceSlug: "ws1",
    orgId: "o",
    orgSlug: "o",
    isReady: true,
  }),
}));
vi.mock("../../contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({
    availableWorkspaces: [],
    currentWorkspace: null,
    currentOrg: null,
    orgs: [],
    switchTo: vi.fn(),
    refresh: vi.fn(),
    isLoading: false,
  }),
}));

vi.mock("../layout/SidebarHead", () => ({ SidebarHead: () => null }));
vi.mock("../layout/SidebarHeader", () => ({ SidebarHeader: () => null }));
vi.mock("../layout/SidebarNav", () => ({ SidebarNav: () => null }));
vi.mock("../layout/SidebarFooter", () => ({ SidebarFooter: () => null }));
vi.mock("../organisms/WorkspaceRailButton", () => ({
  WorkspaceRailButton: () => null,
}));
vi.mock("../layout/sidebar/ProjectList", () => ({ ProjectList: () => null }));
vi.mock("../layout/sidebar/SettingsContent", () => ({
  SettingsContent: () => null,
}));
vi.mock("../layout/sidebar/SidebarRowDialogs", () => ({
  SidebarRowDialogs: () => null,
}));
vi.mock("../CollectionManager", () => ({ default: () => null }));
vi.mock("../WorkflowExportImport", () => ({ default: () => null }));
vi.mock("../CollectionExportImport", () => ({ default: () => null }));
vi.mock("../molecules/ConfirmDialog", () => ({ ConfirmDialog: () => null }));
vi.mock("../molecules/ProjectDeleteDialog", () => ({
  ProjectDeleteDialog: () => null,
}));
vi.mock("../molecules/PromptDialog", () => ({ PromptDialog: () => null }));

const noop = (): void => undefined;

function makeWorkflow(overrides: Partial<Workflow> = {}): Workflow {
  return {
    workflowId: "wf1",
    workspaceId: "ws1",
    name: "Checkout",
    nodes: [
      { nodeId: "start-1", type: "start", position: { x: 0, y: 0 }, config: {} },
      { nodeId: "end-1", type: "end", position: { x: 400, y: 0 }, config: {} },
    ],
    edges: [{ edgeId: "start-end", source: "start-1", target: "end-1" }],
    variables: {},
    tags: [],
    nodeTemplates: [],
    rev: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as Workflow;
}

let server: Workflow;
let listItemsCalls: number;

beforeEach(() => {
  listItemsCalls = 0;
  useSidebarStore.setState({
    workflows: [],
    allWorkflows: [],
    projects: [],
    isRefreshing: false,
    workflowsFailed: false,
    projectsFailed: false,
    searchQuery: "",
    workflowVersion: 0,
    projectVersion: 0,
    activeWorkspaceId: null,
  });
  useNavigationStore.setState({ selectedNavVal: "workflows" });
  (globalThis as unknown as { __APIWEAVE_IPC__: { invoke: ReturnType<typeof vi.fn> } }).__APIWEAVE_IPC__.invoke.mockImplementation(
    async (domain: string, action: string, payload: Record<string, unknown>) => {
      if (domain === "workflows" && action === "get") return { ok: true, data: server };
      if (domain === "workflows" && action === "listItems") {
        listItemsCalls += 1;
        return { ok: true, data: { items: [toWorkflowListItem(server)], total: 1 } };
      }
      if (domain === "workflows" && action === "update") {
        const rest: Record<string, unknown> = { ...payload };
        delete rest["workspaceId"];
        delete rest["workflowId"];
        delete rest["expectedRevision"];
        server = { ...server, ...rest, rev: server.rev + 1 } as Workflow;
        return { ok: true, data: server };
      }
      return { ok: true, data: { items: [], total: 0 } };
    },
  );
});

afterEach(() => {
  vi.clearAllMocks();
});

function App() {
  const tab = useTabStore((state) => state.tabs[0]);
  return (
    <AppContext.Provider
      value={{
        darkMode: false,
        themePreference: "system",
        setThemePreference: () => {},
        autoSaveEnabled: false,
        setAutoSaveEnabled: () => {},
      }}
    >
      <MemoryRouter>
        <PaletteProvider>
          <Sidebar
            collapsed={false}
            onToggleCollapsed={noop}
            onRevealSection={noop}
          />
          {tab && (
            <WorkflowProvider
              workflowId="wf1"
              initialWorkflow={(tab.draft ?? tab.workflow) as never}
            >
              <WorkflowCanvas
                workflowId="wf1"
                workflow={tab.workflow as Workflow}
                draft={tab.draft}
              />
            </WorkflowProvider>
          )}
          <Toaster />
        </PaletteProvider>
      </MemoryRouter>
    </AppContext.Provider>
  );
}

function openUnsavedTab(draftWorkflow: Workflow): void {
  const saved = makeWorkflow();
  useTabStore.setState({
    tabs: [
      {
        id: "wf1",
        workflowId: "wf1",
        workspaceId: "ws1",
        name: "Checkout",
        workflow: saved,
        draft: draftWorkflow,
        isDirty: true,
      },
    ],
    activeTabIdByWorkspace: { ws1: "wf1" },
  } as never);
}

describe("WorkflowCanvas and the sidebar's step count", () => {
  it("gives the sidebar row the new step count after a save that added one", async () => {
    server = makeWorkflow();
    openUnsavedTab(
      makeWorkflow({
        nodes: [
          { nodeId: "start-1", type: "start", position: { x: 0, y: 0 }, config: {} },
          { nodeId: "step-1", type: "http-request", position: { x: 200, y: 0 }, config: { method: "GET", url: "https://example.test" } },
          { nodeId: "end-1", type: "end", position: { x: 400, y: 0 }, config: {} },
        ],
        edges: [
          { edgeId: "start-step", source: "start-1", target: "step-1" },
          { edgeId: "step-end", source: "step-1", target: "end-1" },
        ],
      }),
    );
    render(<App />);
    expect(await screen.findByText("2 nodes")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "s", ctrlKey: true });

    expect(await screen.findByText("3 nodes")).toBeInTheDocument();
  });

  it("does not read the list again when a save leaves the count the same", async () => {
    server = makeWorkflow();
    openUnsavedTab(makeWorkflow({ variables: { mine: "1" } }));
    render(<App />);
    expect(await screen.findByText("2 nodes")).toBeInTheDocument();
    const callsBeforeSave = listItemsCalls;

    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    await waitFor(() => expect(server.variables).toEqual({ mine: "1" }));
    await act(async () => {});

    expect(screen.getByText("2 nodes")).toBeInTheDocument();
    expect(listItemsCalls).toBe(callsBeforeSave);
  });
});
