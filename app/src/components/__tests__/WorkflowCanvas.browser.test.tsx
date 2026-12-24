import { fireEvent, render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Workflow } from "@shared/types/Workflow";
import type { RecordedBrowserStep } from "@shared/types/RecordedBrowserStep";
import WorkflowCanvas from "../WorkflowCanvas";
import { PaletteProvider } from "../../contexts/PaletteContext";
import useTabStore from "../../stores/TabStore";
import { useBrowserRecordingStore } from "../../stores/BrowserRecordingStore";

const shared = vi.hoisted(() => ({ browser: {} as Record<string, string> }));

vi.mock("../../hooks/useScopeContext", () => ({
  useScopeContext: () => ({
    workspaceId: "ws1",
    workspaceSlug: "ws1",
    orgId: "org1",
    orgSlug: "org1",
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

vi.mock("../../contexts/WorkflowContext", () => ({
  useWorkflow: () => ({
    workflowId: "wf1",
    variables: {},
    availableVariables: {},
    browser: shared.browser,
    setBrowser: (next: Record<string, string>) => {
      shared.browser = next;
    },
    registerExtractors: vi.fn(),
    updateVariable: vi.fn(),
    updateVariables: vi.fn(),
    onVariablesDeletedRef: { current: null },
  }),
}));

const workflow: Workflow = {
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
} as Workflow;

const recorded: RecordedBrowserStep = {
  stepId: "browser-recording-1-1",
  config: { action: "navigate", url: "https://example.test/" },
};

describe("WorkflowCanvas browser settings", () => {
  let saves: Array<Record<string, unknown>>;

  beforeEach(() => {
    shared.browser = {};
    saves = [];
    useTabStore.setState({
      tabs: [{ id: "wf1", workflowId: "wf1", workspaceId: "ws1", name: "Localized", workflow, isDirty: false }],
      activeTabIdByWorkspace: { ws1: "wf1" },
    });
    useBrowserRecordingStore.setState({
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
      steps: [recorded],
      placedSteps: [],
      picked: null,
      lastSeq: 1,
      appliedSeq: 1,
      placedSeq: 0,
      ackedSeq: 0,
      acknowledgedStepIds: [],
      resyncPending: false,
      stepSeqById: { [recorded.stepId]: 1 },
      browser: { locale: "fr-FR", timezoneId: "Europe/Paris" },
    });
    const bridge = (globalThis as unknown as { __APIWEAVE_IPC__: { invoke: ReturnType<typeof vi.fn> } }).__APIWEAVE_IPC__;
    bridge.invoke.mockImplementation(async (domain: string, action: string, payload: Record<string, unknown>) => {
      if (domain === "workflows" && action === "get") return { ok: true, data: workflow };
      if (domain === "workflows" && action === "update") {
        saves.push(payload);
        return {
          ok: true,
          data: { ...workflow, ...payload, rev: 2, updatedAt: "2026-01-01T00:00:01.000Z" },
        };
      }
      return { ok: true, data: { items: [], total: 0 } };
    });
  });

  afterEach(() => {
    useBrowserRecordingStore.setState({
      phase: "idle",
      workflowId: null,
      recordingId: null,
      steps: [],
      placedSteps: [],
      browser: {},
    });
  });

  function mountCanvas() {
    return render(
      <MemoryRouter>
        <PaletteProvider>
          <WorkflowCanvas workflowId="wf1" workflow={workflow} />
        </PaletteProvider>
      </MemoryRouter>,
    );
  }

  it("Ctrl+S at once saves the first recorded step and the adopted browser settings", async () => {
    const view = mountCanvas();
    try {
      await vi.waitFor(() => expect(useBrowserRecordingStore.getState().placedSteps).toEqual([recorded]));

      fireEvent.keyDown(window, { key: "s", ctrlKey: true });

      await vi.waitFor(() => expect(saves.length).toBeGreaterThan(0));
      const first = saves[0]!;
      expect(first["browser"]).toEqual({ locale: "fr-FR", timezoneId: "Europe/Paris" });
      expect((first["nodes"] as Array<{ nodeId: string }>).map((node) => node.nodeId)).toContain(recorded.stepId);
    } finally {
      view.unmount();
    }
  });

  it("adopts only the fields the workflow does not already set", async () => {
    shared.browser = { timezoneId: "UTC" };
    const view = mountCanvas();
    try {
      await vi.waitFor(() => expect(useBrowserRecordingStore.getState().placedSteps).toEqual([recorded]));
      expect(shared.browser).toEqual({ locale: "fr-FR", timezoneId: "UTC" });
    } finally {
      view.unmount();
    }
  });
});
