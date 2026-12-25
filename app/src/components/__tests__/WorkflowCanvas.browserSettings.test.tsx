import { act, fireEvent, render, screen } from "@testing-library/react";
import { Toaster } from "sonner";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Workflow } from "@shared/types/Workflow";
import WorkflowCanvas from "../WorkflowCanvas";
import { AppContext } from "../../contexts/AppContext";
import { PaletteProvider } from "../../contexts/PaletteContext";
import { WorkflowProvider } from "../../contexts/WorkflowContext";
import useTabStore from "../../stores/TabStore";
import { useBrowserRecordingStore } from "../../stores/BrowserRecordingStore";
import { isWorkflowUnsaved } from "../../stores/PendingEditsStore";

vi.mock("../../hooks/useScopeContext", () => ({
  useScopeContext: () => ({ workspaceId: "ws1", workspaceSlug: "ws1", orgId: "o", orgSlug: "o", isReady: true }),
}));
vi.mock("../../contexts/WorkspaceContext", async () => ({
  default: (await import("react")).createContext(null),
  useWorkspace: () => ({ availableWorkspaces: [], currentWorkspace: null, currentOrg: null, orgs: [], switchTo: vi.fn(), refresh: vi.fn(), isLoading: false }),
}));

const FR = { locale: "fr-FR", timezoneId: "Europe/Paris" };
const EN = { locale: "en-US", timezoneId: "UTC" };
const base = {
  workflowId: "wf1",
  workspaceId: "ws1",
  name: "Localized",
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
} as unknown as Workflow;

let server: Workflow;
let saves: Array<Record<string, unknown>>;
let events: string[];
let startRecording: ReturnType<typeof vi.fn>;

function mount(workflow: Workflow, options: { readonly autoSave?: boolean; readonly toaster?: boolean } = {}) {
  server = workflow;
  useTabStore.setState({
    tabs: [{ id: "wf1", workflowId: "wf1", workspaceId: "ws1", name: "Localized", workflow, isDirty: false }],
    activeTabIdByWorkspace: { ws1: "wf1" },
  } as never);
  function App() {
    const wf = useTabStore((s) => s.tabs[0]?.workflow);
    const canvas = (
      <MemoryRouter>
        <PaletteProvider>
          <WorkflowProvider workflowId="wf1" initialWorkflow={workflow as never}>
            <WorkflowCanvas workflowId="wf1" workflow={wf as Workflow} />
            {options.toaster === true ? <Toaster /> : null}
          </WorkflowProvider>
        </PaletteProvider>
      </MemoryRouter>
    );
    return options.autoSave === false ? (
      <AppContext.Provider value={{ darkMode: false, themePreference: "system", setThemePreference: () => {}, autoSaveEnabled: false, setAutoSaveEnabled: () => {} }}>
        {canvas}
      </AppContext.Provider>
    ) : (
      canvas
    );
  }
  return render(<App />);
}

const settle = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });

async function openBrowserDialog() {
  fireEvent.click(screen.getAllByRole("button", { name: /more actions/i })[0]!);
  await settle(50);
  fireEvent.click(await screen.findByRole("menuitem", { name: /Browser for this workflow/ }));
  await screen.findByLabelText("Language");
}

beforeEach(() => {
  saves = [];
  events = [];
  startRecording = vi.fn(async () => {
    events.push("start");
    return { recordingId: "recording-1", workspaceId: "ws1", workflowId: "wf1", operation: "record", anchorId: "start-1", browser: FR };
  });
  (globalThis as unknown as { __APIWEAVE_IPC__: { invoke: ReturnType<typeof vi.fn> } }).__APIWEAVE_IPC__.invoke.mockImplementation(
    async (domain: string, action: string, payload: Record<string, unknown>) => {
      if (domain === "workflows" && action === "get") return { ok: true, data: server };
      if (domain === "workflows" && action === "update") {
        saves.push(payload);
        events.push("save");
        const browser = payload["browser"] as Record<string, string> | undefined;
        const rest: Record<string, unknown> = { ...payload };
        delete rest["workspaceId"];
        delete rest["workflowId"];
        delete rest["expectedRevision"];
        const next = { ...server, ...rest, rev: server.rev + 1 } as Record<string, unknown>;
        if (browser !== undefined && Object.keys(browser).length === 0) delete next["browser"];
        server = next as unknown as Workflow;
        return { ok: true, data: server };
      }
      return { ok: true, data: { items: [], total: 0 } };
    },
  );
  (window as unknown as { __APIWEAVE_BROWSER__: Record<string, unknown> }).__APIWEAVE_BROWSER__ = {
    getSettings: vi.fn(),
    setSettings: vi.fn(),
    listInstalled: vi.fn(),
    startRecording,
    stopRecording: vi.fn(async () => undefined),
    recordingStatus: vi.fn(async () => null),
    ackRecording: vi.fn(async () => undefined),
    discardRecording: vi.fn(async () => undefined),
    repickElement: vi.fn(),
    rerecordFrom: vi.fn(),
    recordAfter: vi.fn(),
    onRecording: vi.fn(() => () => undefined),
  };
});

afterEach(() => {
  delete (window as unknown as { __APIWEAVE_BROWSER__?: unknown }).__APIWEAVE_BROWSER__;
  useBrowserRecordingStore.setState({
    phase: "idle",
    workflowId: null,
    recordingId: null,
    steps: [],
    placedSteps: [],
    browser: {},
  });
});

describe("WorkflowCanvas browser settings", () => {
  it("clearing both fields in the dialog marks the tab unsaved and saves {}", async () => {
    const view = mount({ ...base, browser: FR } as Workflow);
    try {
      await settle(300);
      await openBrowserDialog();
      fireEvent.change(screen.getByLabelText("Language"), { target: { value: "" } });
      fireEvent.change(screen.getByLabelText("Time zone"), { target: { value: "" } });
      fireEvent.click(screen.getByRole("button", { name: "Apply" }));

      await vi.waitFor(() => {
        expect(useTabStore.getState().tabs[0]?.isDirty).toBe(true);
        expect(isWorkflowUnsaved("wf1")).toBe(true);
      });
      await vi.waitFor(() => expect(saves.length).toBeGreaterThan(0), { timeout: 3000 });
      expect(saves[0]?.["browser"]).toEqual({});
      expect(server.browser).toBeUndefined();
    } finally {
      view.unmount();
    }
  }, 20000);

  it("undoing a saved first recording clears the stored browser settings", async () => {
    const step = { stepId: "browser-recording-1-1", config: { action: "navigate", url: "https://example.test/" } } as never;
    const view = mount(base);
    try {
      await settle(700);
      act(() => useBrowserRecordingStore.setState({
        phase: "recording",
        stopping: false,
        operation: "record",
        workspaceId: "ws1",
        workflowId: "wf1",
        nodeId: null,
        recordingId: "recording-1",
        anchorId: "start-1",
        frameId: null,
        frameLabel: "Recording",
        rerecordScope: null,
        steps: [step],
        placedSteps: [],
        picked: null,
        lastSeq: 1,
        appliedSeq: 1,
        placedSeq: 0,
        ackedSeq: 0,
        acknowledgedStepIds: [],
        resyncPending: false,
        stepSeqById: { "browser-recording-1-1": 1 },
        browser: FR,
      }));
      await vi.waitFor(() => expect(server.browser).toEqual(FR), { timeout: 3000 });
      act(() => useBrowserRecordingStore.setState({ phase: "idle", workflowId: null, recordingId: null, steps: [], placedSteps: [], browser: {} }));
      fireEvent.keyDown(window, { key: "z", ctrlKey: true });
      await vi.waitFor(() => {
        expect(server.nodes.some((node) => node.nodeId === "browser-recording-1-1")).toBe(false);
        expect(server.browser).toBeUndefined();
      }, { timeout: 3000 });
    } finally {
      view.unmount();
    }
  }, 20000);

  it("the JSON editor's browser {} clears the stored settings", async () => {
    const view = mount({ ...base, browser: FR } as Workflow);
    try {
      await settle(300);
      fireEvent.keyDown(window, { key: "j", ctrlKey: true });
      const editor = await screen.findByLabelText("Workflow JSON editor");
      const json = JSON.parse((editor as HTMLTextAreaElement).value) as Record<string, unknown>;
      json["browser"] = {};
      fireEvent.change(editor, { target: { value: JSON.stringify(json, null, 2) } });
      fireEvent.click(screen.getByRole("button", { name: "Apply" }));
      await vi.waitFor(() => expect(server.browser).toBeUndefined());
      expect(saves.some((payload) => JSON.stringify(payload["browser"]) === "{}")).toBe(true);
    } finally {
      view.unmount();
    }
  }, 20000);

  it("the JSON editor's omitted browser keeps the stored settings and variables", async () => {
    const view = mount({ ...base, browser: FR, variables: { a: "1" } } as Workflow);
    try {
      await settle(300);
      fireEvent.keyDown(window, { key: "j", ctrlKey: true });
      const editor = await screen.findByLabelText("Workflow JSON editor");
      const json = JSON.parse((editor as HTMLTextAreaElement).value) as Record<string, unknown>;
      delete json["browser"];
      delete json["variables"];
      fireEvent.change(editor, { target: { value: JSON.stringify(json) } });
      fireEvent.click(screen.getByRole("button", { name: "Apply" }));
      await vi.waitFor(() => expect(saves.length).toBeGreaterThan(0));
      expect(server.browser).toEqual(FR);
      expect(server.variables).toEqual({ a: "1" });
    } finally {
      view.unmount();
    }
  }, 20000);

  it("suggests the workflow's variables in the Record dialog's start address", async () => {
    const view = mount({ ...base, variables: { site: "https://shop.test" } } as Workflow);
    try {
      await settle(300);
      fireEvent.click(screen.getAllByRole("button", { name: /record/i })[0]!);
      await settle(50);
      fireEvent.change(screen.getByRole("dialog").querySelector("input")!, { target: { value: "{{variables." } });
      expect(await screen.findByText("variables.site")).toBeInTheDocument();
    } finally {
      view.unmount();
    }
  }, 20000);

  it("disables Record while saving and ignores a second press", async () => {
    const view = mount(base, { autoSave: false });
    const invoke = (globalThis as unknown as { __APIWEAVE_IPC__: { invoke: ReturnType<typeof vi.fn> } }).__APIWEAVE_IPC__.invoke;
    const normal = invoke.getMockImplementation() as (domain: string, action: string, payload: unknown) => Promise<unknown>;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    invoke.mockImplementation(async (domain: string, action: string, payload: never) => {
      if (domain === "workflows" && action === "update") await gate;
      return normal(domain, action, payload);
    });
    try {
      await settle(300);
      fireEvent.click(screen.getAllByRole("button", { name: /record/i })[0]!);
      await settle(50);
      const dialog = screen.getByRole("dialog");
      fireEvent.change(dialog.querySelector("input")!, { target: { value: "https://one.test/" } });
      fireEvent.click(screen.getByRole("button", { name: "Start recording" }));
      await settle(30);
      expect(screen.getAllByRole("button", { name: /record/i })[0]).toBeDisabled();
      fireEvent.click(screen.getAllByRole("button", { name: /record/i })[0]!);
      await settle(50);
      expect(screen.queryByRole("dialog")).toBeNull();
      release();
      await vi.waitFor(() => expect(events).toContain("start"));
      expect(events.filter((event) => event === "start")).toHaveLength(1);
      expect(startRecording.mock.calls[0]?.[0]).toMatchObject({ startUrl: "https://one.test/" });
    } finally {
      release();
      view.unmount();
    }
  }, 20000);

  it("does not open a browser when the canvas is left while the save runs", async () => {
    const view = mount(base, { autoSave: false });
    const invoke = (globalThis as unknown as { __APIWEAVE_IPC__: { invoke: ReturnType<typeof vi.fn> } }).__APIWEAVE_IPC__.invoke;
    const normal = invoke.getMockImplementation() as (domain: string, action: string, payload: unknown) => Promise<unknown>;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let saveStarted!: () => void;
    const started = new Promise<void>((resolve) => { saveStarted = resolve; });
    invoke.mockImplementation(async (domain: string, action: string, payload: never) => {
      if (domain === "workflows" && action === "update") {
        saveStarted();
        await gate;
      }
      return normal(domain, action, payload);
    });
    try {
      await settle(300);
      fireEvent.click(screen.getAllByRole("button", { name: /record/i })[0]!);
      await settle(50);
      const dialog = screen.getByRole("dialog");
      fireEvent.change(dialog.querySelector("input")!, { target: { value: "https://one.test/" } });
      fireEvent.click(screen.getByRole("button", { name: "Start recording" }));
      await started;
      view.unmount();
      release();
      await settle(300);
      expect(startRecording).not.toHaveBeenCalled();
    } finally {
      release();
    }
  }, 20000);

  it("saves before starting a recording, and warns when the stored values differ from the recording's", async () => {
    const view = mount(base, { autoSave: false, toaster: true });
    try {
      await settle(300);
      await openBrowserDialog();
      fireEvent.change(screen.getByLabelText("Language"), { target: { value: "en-US" } });
      fireEvent.change(screen.getByLabelText("Time zone"), { target: { value: "UTC" } });
      fireEvent.click(screen.getByRole("button", { name: "Apply" }));
      await settle(50);

      fireEvent.click(screen.getAllByRole("button", { name: /record/i })[0]!);
      await settle(50);
      const input = screen.getByRole("dialog").querySelector("input")!;
      fireEvent.change(input, { target: { value: "https://example.test/" } });
      fireEvent.click(screen.getByRole("button", { name: "Start recording" }));
      await vi.waitFor(() => expect(events).toContain("start"));
      expect(events.indexOf("save")).toBeGreaterThanOrEqual(0);
      expect(events.indexOf("save")).toBeLessThan(events.indexOf("start"));
      expect(server.browser).toEqual(EN);

      const step = { stepId: "browser-recording-1-1", config: { action: "navigate", url: "https://example.test/" } } as never;
      act(() => useBrowserRecordingStore.setState({
        phase: "recording",
        stopping: false,
        operation: "record",
        workspaceId: "ws1",
        workflowId: "wf1",
        nodeId: null,
        recordingId: "recording-1",
        anchorId: "start-1",
        frameId: null,
        frameLabel: "Recording",
        rerecordScope: null,
        steps: [step],
        placedSteps: [],
        picked: null,
        lastSeq: 1,
        appliedSeq: 1,
        placedSeq: 0,
        ackedSeq: 0,
        acknowledgedStepIds: [],
        resyncPending: false,
        stepSeqById: { "browser-recording-1-1": 1 },
        browser: FR,
      }));
      await screen.findByText(/The recording used fr-FR and Europe\/Paris, but this workflow stores en-US and UTC\. Record again, or change the setting under More actions → Browser for this workflow…/);
      expect(server.browser).toEqual(EN);
    } finally {
      view.unmount();
    }
  }, 20000);
});
