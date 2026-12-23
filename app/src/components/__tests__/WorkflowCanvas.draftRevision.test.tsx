import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Toaster } from "sonner";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Workflow } from "@shared/types/Workflow";
import WorkflowCanvas from "../WorkflowCanvas";
import { AppContext } from "../../contexts/AppContext";
import { PaletteProvider } from "../../contexts/PaletteContext";
import { WorkflowProvider } from "../../contexts/WorkflowContext";
import useTabStore from "../../stores/TabStore";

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
let saves: Array<Record<string, unknown>>;

beforeEach(() => {
  saves = [];
  (globalThis as unknown as { __APIWEAVE_IPC__: { invoke: ReturnType<typeof vi.fn> } }).__APIWEAVE_IPC__.invoke.mockImplementation(
    async (domain: string, action: string, payload: Record<string, unknown>) => {
      if (domain === "workflows" && action === "get") return { ok: true, data: server };
      if (domain === "workflows" && action === "update") {
        saves.push(payload);
        if (payload["expectedRevision"] !== undefined && payload["expectedRevision"] !== server.rev) {
          return {
            ok: false,
            error: { code: "conflict", message: "workflow revision changed before the write could be applied" },
          };
        }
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

describe("WorkflowCanvas draft revision", () => {
  it("saves a reopened draft against its own revision and shows the conflict choices", async () => {
    const base = makeWorkflow();
    const draft = makeWorkflow({ variables: { mine: "1" } });
    const agent = makeWorkflow({ rev: 2, variables: { fromAgent: "1" } });
    server = agent;
    useTabStore.setState({
      tabs: [
        {
          id: "wf1",
          workflowId: "wf1",
          workspaceId: "ws1",
          name: "Checkout",
          workflow: base,
          draft,
          isDirty: true,
        },
      ],
      activeTabIdByWorkspace: { ws1: "wf1" },
    } as never);

    // Opening the workflow again reads the agent's newer version.
    act(() => useTabStore.getState().openTab(agent));

    function App() {
      const tab = useTabStore((state) => state.tabs[0]!);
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
              <WorkflowProvider workflowId="wf1" initialWorkflow={(tab.draft ?? tab.workflow) as never}>
                <WorkflowCanvas
                  workflowId="wf1"
                  workflow={tab.workflow as Workflow}
                  draft={tab.draft}
                />
                <Toaster />
              </WorkflowProvider>
            </PaletteProvider>
          </MemoryRouter>
        </AppContext.Provider>
      );
    }

    render(<App />);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    fireEvent.keyDown(window, { key: "s", ctrlKey: true });

    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0]!["expectedRevision"]).toBe(1);
    expect(await screen.findByText(/changed elsewhere/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Load latest" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Overwrite" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Load latest" }));
    await waitFor(() => {
      const tab = useTabStore.getState().tabs[0]!;
      expect(tab.workflow?.rev).toBe(2);
      expect(tab.draft).toBeUndefined();
      expect(tab.isDirty).toBe(false);
    });
  });
});
