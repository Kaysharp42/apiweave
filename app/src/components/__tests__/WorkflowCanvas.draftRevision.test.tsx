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
import usePendingEditsStore, { settleTabsForSwitch } from "../../stores/PendingEditsStore";
import useWorkspaceSwitcherStore from "../../stores/WorkspaceSwitcherStore";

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
/** The open branch has no such workflow. */
let missing = false;

beforeEach(() => {
  saves = [];
  missing = false;
  (globalThis as unknown as { __APIWEAVE_IPC__: { invoke: ReturnType<typeof vi.fn> } }).__APIWEAVE_IPC__.invoke.mockImplementation(
    async (domain: string, action: string, payload: Record<string, unknown>) => {
      if (missing && domain === "workflows") {
        return { ok: false, error: { code: "not_found", message: "Workflow not found" } };
      }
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

/** The active tab's canvas, as the shell mounts it, with auto-save off. */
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
          {tab && (
            <WorkflowProvider workflowId="wf1" initialWorkflow={(tab.draft ?? tab.workflow) as never}>
              <WorkflowCanvas workflowId="wf1" workflow={tab.workflow as Workflow} draft={tab.draft} />
            </WorkflowProvider>
          )}
          <Toaster />
        </PaletteProvider>
      </MemoryRouter>
    </AppContext.Provider>
  );
}

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });

/** One tab per id, each holding an unsaved variable unless told otherwise. */
function openTabs(ids: readonly string[], unsaved = true): void {
  useTabStore.setState({
    tabs: ids.map((id) => ({
      id,
      workflowId: id,
      workspaceId: "ws1",
      name: id,
      workflow: makeWorkflow({ workflowId: id }),
      ...(unsaved ? { draft: makeWorkflow({ workflowId: id, variables: { mine: "1" } }) } : {}),
      isDirty: unsaved,
    })),
    activeTabIdByWorkspace: { ws1: ids[0]! },
  } as never);
}

async function discardForSwitch(ids: readonly string[]) {
  const pending = settleTabsForSwitch(ids);
  for (let asked = 0; asked < ids.length; asked += 1) {
    await waitFor(() => expect(usePendingEditsStore.getState().promptFor).not.toBeNull());
    act(() => usePendingEditsStore.getState().answer("discard"));
  }
  return (await pending)!;
}

describe("WorkflowCanvas and a branch switch", () => {
  it("takes down a conflict toast, and its Overwrite, when the branch changes", async () => {
    const status = (branch: string) =>
      new Map([["ws1", { branch } as never]]);
    useWorkspaceSwitcherStore.setState({ statuses: status("main") });
    server = makeWorkflow({ rev: 2 });
    openTabs(["wf1"]);
    render(<App />);
    await settle();
    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    expect(await screen.findByRole("button", { name: "Overwrite" })).toBeInTheDocument();

    act(() => useWorkspaceSwitcherStore.setState({ statuses: status("fix/vat") }));

    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Overwrite" })).not.toBeInTheDocument(),
    );
  });

  it("lets a switch past edits the open branch cannot save, and keeps them to save after it", async () => {
    missing = true;
    server = makeWorkflow();
    openTabs(["wf1"]);
    render(<App />);
    await settle();

    // Resolves without asking anything.
    const edits = await act(() => settleTabsForSwitch(["wf1"]));
    expect(edits).not.toBeNull();
    missing = false;
    await act(async () => edits!.discard());
    fireEvent.keyDown(window, { key: "s", ctrlKey: true });

    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0]!["variables"]).toEqual({ mine: "1" });
  });

  it("keeps discarded edits through a refused switch and drops them, mounted and background, after one that happens", async () => {
    server = makeWorkflow();
    openTabs(["wf1", "wf2"]);
    render(<App />);
    await settle();

    const refused = await discardForSwitch(["wf1", "wf2"]);
    act(() => refused.keep());
    expect(useTabStore.getState().tabs.map((t) => t.draft?.variables)).toEqual([
      { mine: "1" },
      { mine: "1" },
    ]);

    const switched = await discardForSwitch(["wf1", "wf2"]);
    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    await settle();
    expect(saves).toHaveLength(0);

    await act(async () => switched.discard());
    expect(useTabStore.getState().tabs.map((t) => [t.isDirty, t.draft])).toEqual([
      [false, undefined],
      [false, undefined],
    ]);
    // The mounted canvas holds the server's graph: saving it writes none of the edit.
    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    await settle();
    expect(saves.every((save) => JSON.stringify(save["variables"]) === "{}")).toBe(true);
    expect(useTabStore.getState().tabs[0]!.isDirty).toBe(false);
  });

  it.each([
    ["closes a saved tab", false, 0],
    ["keeps a tab with unsaved edits", true, 1],
  ])("%s whose workflow the open branch lacks", async (_name, unsaved, left) => {
    const invoke = (globalThis as unknown as { __APIWEAVE_IPC__: { invoke: ReturnType<typeof vi.fn> } }).__APIWEAVE_IPC__.invoke;
    invoke.mockImplementation(async (domain: string, action: string) =>
      domain === "workflows" && action === "get"
        ? { ok: false, error: { code: "not_found", message: "Workflow not found" } }
        : { ok: true, data: { items: [], total: 0 } },
    );
    openTabs(["wf1"], unsaved);
    render(<App />);
    await settle();

    expect(useTabStore.getState().tabs).toHaveLength(left);
  });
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

describe("WorkflowCanvas and a run that waits", () => {
  it("shows under the toolbar what the run waits for", async () => {
    const invoke = (globalThis as unknown as { __APIWEAVE_IPC__: { invoke: ReturnType<typeof vi.fn> } }).__APIWEAVE_IPC__.invoke;
    const other = invoke.getMockImplementation() as (domain: string, action: string, payload: Record<string, unknown>) => Promise<unknown>;
    invoke.mockImplementation(async (domain: string, action: string, payload: Record<string, unknown>) => {
      if (domain === "runs" && action === "checkInputs") return { ok: true, data: { missing: [] } };
      if (domain === "runs" && action === "create") return { ok: true, data: { runId: "run-1" } };
      if (domain === "runs" && action === "get") {
        return { ok: true, data: { runId: "run-1", status: "running", results: [], waitingFor: "Answer in the terminal." } };
      }
      return other(domain, action, payload);
    });
    server = makeWorkflow();
    openTabs(["wf1"], false);
    render(<App />);
    await settle();

    fireEvent.click(screen.getByRole("button", { name: "Run" }));

    expect(await screen.findByText("Waiting: Answer in the terminal.")).toBeInTheDocument();
  });
});
