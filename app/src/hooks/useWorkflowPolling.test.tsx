import type { MutableRefObject } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Edge, Node } from "@xyflow/react";
import type { RunStartedEvent } from "@shared/types/RunStartedEvent";
import type { RunHistoryPage, RunSummary } from "@shared/types";
import useWorkflowPolling from "./useWorkflowPolling";
import useRunStatusStore from "../stores/RunStatusStore";
import useMissingRunInputsStore from "../stores/MissingRunInputsStore";
import useLeftOutStepsStore from "../stores/LeftOutStepsStore";
import useTabStore from "../stores/TabStore";
import { comparedConfigOf } from "../utils/comparedConfig";
import { captureCanvasHistory, recordCanvasHistory } from "../utils/canvasHistory";
import type { CanvasEdge } from "../types/CanvasEdge";
import type { CanvasNode } from "../types/CanvasNode";
import type { RunInputCheck } from "@shared/types/RunInputCheck";

type HistoryRun = Partial<RunSummary>;

type HistoryPage = Pick<RunHistoryPage, "nextCursor"> & {
  items: HistoryRun[];
};

const onRunStartedMock = vi.hoisted(() => vi.fn());
const onRunProgressMock = vi.hoisted(() => vi.fn());
const historyMock = vi.hoisted(() => vi.fn());
const createIterationsMock = vi.hoisted(() => vi.fn());
const createMock = vi.hoisted(() => vi.fn());
const latestRun = vi.hoisted(() => ({
  value: undefined as HistoryRun | undefined,
}));
const failedRun = vi.hoisted(() => ({
  value: undefined as HistoryRun | undefined,
}));
// Every value set unless a test says otherwise: the run gate asks before each run.
const checkInputsMock = vi.hoisted(() =>
  vi.fn().mockResolvedValue({ workspaceId: "ws1", workflowId: "wf1", workflowName: "Login", environment: null, missing: [] }),
);
const toastErrorMock = vi.hoisted(() => vi.fn());
const toastWarningMock = vi.hoisted(() => vi.fn());
const toastSuccessMock = vi.hoisted(() => vi.fn());

vi.mock("../utils/apiweaveClient", () => ({
  apiweave: {
    runs: {
      history: historyMock,
      get: vi.fn().mockResolvedValue({ runId: "r", results: [] }),
      checkInputs: checkInputsMock,
      create: createMock,
      createIterations: createIterationsMock,
    },
  },
  onRunProgress: onRunProgressMock,
  onRunStarted: onRunStartedMock,
  IpcError: class IpcError extends Error {},
}));

vi.mock("sonner", () => ({
  toast: { error: toastErrorMock, warning: toastWarningMock, info: vi.fn(), success: toastSuccessMock, dismiss: vi.fn() },
}));

type Listener = (event: RunStartedEvent) => void;

/** Capture the run-started listener the hook registers, so a test can fire it. */
function captureRunStarted(): () => Listener {
  let listener: Listener | null = null;
  onRunStartedMock.mockImplementation((callback: Listener) => {
    listener = callback;
    return () => {
      listener = null;
    };
  });
  return () => {
    if (listener === null) throw new Error("no run-started listener registered");
    return listener;
  };
}

const NODES: Node[] = [
  { id: "start-1", type: "start", position: { x: 0, y: 0 }, data: {} },
  { id: "http-1", type: "http-request", position: { x: 200, y: 0 }, data: { label: "Get user" } },
];

const DEFAULT_EDGES: EdgeInput[] = [
  { id: "e0", source: "start-1", target: "http-1" },
];

type EdgeInput = {
  id?: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
};

type SetNodes = (updater: (nds: Node[]) => Node[]) => void;

type SetEdges = (updater: (eds: Edge[]) => Edge[]) => void;

function setup(
  options: {
    nodes?: Node[];
    edges?: EdgeInput[];
    setNodes?: SetNodes;
    setEdges?: SetEdges;
    showStepRef?: MutableRefObject<(nodeId: string) => void>;
  } = {},
) {
  const camera = {
    onRunStart: vi.fn(),
    onNodeShown: vi.fn(),
    onRunSettled: vi.fn(),
  };
  const view = renderHook(() =>
    useWorkflowPolling({
      workspaceId: "ws1",
      workflowId: "wf1",
      browser: {},
      nodes: options.nodes ?? NODES,
      edges: options.edges ?? DEFAULT_EDGES,
      setNodes: options.setNodes ?? vi.fn(),
      setEdges: options.setEdges ?? vi.fn(),
      selectedEnvironment: null,
      ...(options.showStepRef === undefined ? {} : { showStepRef: options.showStepRef }),
      camera,
    }),
  );
  return { camera, ...view };
}

function defaultHistory(): void {
  historyMock.mockReset();
  latestRun.value = undefined;
  failedRun.value = undefined;
  historyMock.mockImplementation(
    async (input: { status?: string }): Promise<HistoryPage> => {
      const run = input.status === "failed" ? failedRun.value : latestRun.value;
      return { items: run ? [run] : [], nextCursor: null };
    },
  );
}

describe("useWorkflowPolling — adopting a run it did not start", () => {
  beforeEach(() => {
    onRunStartedMock.mockReset();
    onRunProgressMock.mockReset();
    onRunProgressMock.mockReturnValue(() => undefined);
    defaultHistory();
    useRunStatusStore.setState({ byWorkflow: {} });
  });

  it("streams and follows a run started elsewhere for the open workflow", async () => {
    const listener = captureRunStarted();
    const { camera, result } = setup();

    await act(async () => {
      listener()({ runId: "run-agent", workspaceId: "ws1", workflowId: "wf1", iteration: null, startedBy: null });
    });

    expect(onRunProgressMock).toHaveBeenCalledWith(
      "run-agent",
      expect.any(Function),
    );
    expect(result.current.currentRunId).toBe("run-agent");
    expect(result.current.isRunning).toBe(true);
    // The camera is engaged on the entry points, exactly as for a local run —
    // this is the "camera follows an agent's run" guarantee.
    expect(camera.onRunStart).toHaveBeenCalledWith(["start-1"]);
  });

  it("ignores a run belonging to another workflow or workspace", async () => {
    const listener = captureRunStarted();
    const { result } = setup();

    await act(async () => {
      listener()({ runId: "other-wf", workspaceId: "ws1", workflowId: "wf2", iteration: null, startedBy: null });
      listener()({ runId: "other-ws", workspaceId: "ws2", workflowId: "wf1", iteration: null, startedBy: null });
    });

    expect(onRunProgressMock).not.toHaveBeenCalled();
    expect(result.current.currentRunId).toBeNull();
  });

  it("publishes its run to the footer's status store", async () => {
    const unsubscribe = vi.fn();
    onRunProgressMock.mockReturnValue(unsubscribe);
    const listener = captureRunStarted();
    const { result } = setup();

    await act(async () => {
      listener()({ runId: "run-footer", workspaceId: "ws1", workflowId: "wf1", iteration: null, startedBy: null });
    });

    expect(useRunStatusStore.getState().byWorkflow["wf1"]).toMatchObject({
      runId: "run-footer",
      phase: "running",
      leftOutSteps: 0,
    });

    const progress = onRunProgressMock.mock.calls[0]![1] as (event: {
      kind: string;
      runId: string;
      status: string;
    }) => void;
    // Only the end ends it: not a wait, nor an event this page does not know.
    await act(async () => {
      for (const kind of ["run.waiting", "run.unknown"]) progress({ kind, runId: "run-footer", status: "" });
    });
    expect(unsubscribe).not.toHaveBeenCalled();

    await act(async () => {
      progress({ kind: "run.finished", runId: "run-footer", status: "failed" });
    });

    await waitFor(() => expect(result.current.isRunning).toBe(false));
    expect(useRunStatusStore.getState().byWorkflow["wf1"]).toMatchObject({
      runId: "run-footer",
      phase: "failed",
    });
  });

  it("does not hijack a run it is already streaming", async () => {
    const listener = captureRunStarted();
    const { result } = setup();

    await act(async () => {
      listener()({ runId: "run-first", workspaceId: "ws1", workflowId: "wf1", iteration: null, startedBy: null });
    });
    await act(async () => {
      listener()({ runId: "run-second", workspaceId: "ws1", workflowId: "wf1", iteration: null, startedBy: null });
    });

    expect(result.current.currentRunId).toBe("run-first");
    expect(onRunProgressMock).toHaveBeenCalledTimes(1);
  });

  it("picks up a run already in flight when the canvas mounts", async () => {
    captureRunStarted();
    latestRun.value = { runId: "run-inflight", status: "running" };
    const { camera, result } = setup();

    await waitFor(() => expect(result.current.currentRunId).toBe("run-inflight"));
    expect(onRunProgressMock).toHaveBeenCalledWith(
      "run-inflight",
      expect.any(Function),
    );
    expect(camera.onRunStart).toHaveBeenCalledWith(["start-1"]);
  });

  it("reports when the mount-time in-progress check has settled", async () => {
    captureRunStarted();
    let settle: () => void = () => {};
    const pending = new Promise<HistoryPage>((resolve) => {
      settle = () => resolve({ items: [], nextCursor: null });
    });
    historyMock.mockImplementation((input: { status?: string }) =>
      input.status === "failed"
        ? Promise.resolve({ items: [], nextCursor: null })
        : pending,
    );
    const { result } = setup();

    expect(result.current.hasCheckedInProgressRun).toBe(false);

    await act(async () => {
      settle();
    });
    await waitFor(() =>
      expect(result.current.hasCheckedInProgressRun).toBe(true),
    );
  });

  it("does not paint a recorded run over a live run adopted while it loaded", async () => {
    const listener = captureRunStarted();
    const { apiweave } = await import("../utils/apiweaveClient");
    type RunRecord = Awaited<ReturnType<typeof apiweave.runs.get>>;
    let resolveRecord: (run: RunRecord) => void = () => {};
    vi.mocked(apiweave.runs.get).mockImplementationOnce(
      () =>
        new Promise<RunRecord>((resolve) => {
          resolveRecord = resolve;
        }),
    );
    const { result } = setup();

    let loaded: Promise<boolean> = Promise.resolve(true);
    act(() => {
      loaded = result.current.loadHistoricalRun({ runId: "run-old" });
    });
    await act(async () => {
      listener()({ runId: "run-live", workspaceId: "ws1", workflowId: "wf1", iteration: null, startedBy: null });
    });
    await act(async () => {
      resolveRecord({ runId: "run-old", results: [] } as unknown as RunRecord);
    });

    await expect(loaded).resolves.toBe(false);
    expect(result.current.currentRunId).toBe("run-live");
  });

  it("leaves the canvas alone when the latest run has already finished", async () => {
    captureRunStarted();
    latestRun.value = { runId: "run-done", status: "completed" };
    const { result } = setup();

    await waitFor(() =>
      expect(historyMock).toHaveBeenCalledWith({
        workspaceId: "ws1",
        workflowId: "wf1",
        limit: 1,
      }),
    );
    expect(result.current.currentRunId).toBeNull();
    expect(onRunProgressMock).not.toHaveBeenCalled();
  });

  it("asks history for one summary row for the latest and latest failed lookups", async () => {
    captureRunStarted();
    const { result } = setup();

    await waitFor(() =>
      expect(historyMock).toHaveBeenCalledWith({
        workspaceId: "ws1",
        workflowId: "wf1",
        limit: 1,
      }),
    );
    await waitFor(() =>
      expect(historyMock).toHaveBeenCalledWith({
        workspaceId: "ws1",
        workflowId: "wf1",
        status: "failed",
        limit: 1,
      }),
    );
    await waitFor(() =>
      expect(result.current.hasCheckedInProgressRun).toBe(true),
    );
  });

  it("adopts a running latest summary with its iteration", async () => {
    captureRunStarted();
    latestRun.value = {
      runId: "run-iter",
      status: "running",
      iteration: { groupId: "grp", index: 2, count: 3 },
    };
    const { result } = setup();

    await waitFor(() => expect(result.current.currentRunId).toBe("run-iter"));
    expect(result.current.currentIteration).toEqual({
      groupId: "grp",
      index: 2,
      count: 3,
    });
  });

  it("adopts the latest run even when the failed-run lookup never settles", async () => {
    captureRunStarted();
    historyMock.mockImplementation((input: { status?: string }) => {
      if (input.status === "failed") return new Promise<HistoryPage>(() => {});
      return Promise.resolve({
        items: [{ runId: "run-independent", status: "running" }],
        nextCursor: null,
      });
    });
    const { result } = setup();

    await waitFor(() =>
      expect(result.current.currentRunId).toBe("run-independent"),
    );
    await waitFor(() =>
      expect(result.current.hasCheckedInProgressRun).toBe(true),
    );
  });

  it("still marks the in-progress check settled when history rejects", async () => {
    captureRunStarted();
    historyMock.mockImplementation((input: { status?: string }) => {
      if (input.status === "failed") {
        return Promise.resolve({ items: [], nextCursor: null });
      }
      return Promise.reject(new Error("history unavailable"));
    });
    const { result } = setup();

    await waitFor(() =>
      expect(result.current.hasCheckedInProgressRun).toBe(true),
    );
    expect(result.current.currentRunId).toBeNull();
  });
});

describe("useWorkflowPolling — running with data", () => {
  const iteration = (index: number) => ({ groupId: "grp", index, count: 2 });
  // jsdom's File has no text(); Chromium's does.
  const dataFile = (content: string, name: string): File =>
    Object.assign(new File([content], name), { text: async () => content });

  beforeEach(() => {
    onRunStartedMock.mockReset();
    onRunProgressMock.mockReset();
    onRunProgressMock.mockReturnValue(() => undefined);
    defaultHistory();
    createIterationsMock.mockReset();
    toastErrorMock.mockReset();
    toastSuccessMock.mockReset();
  });

  it("runs once per row of a CSV file and shows which iteration is on screen", async () => {
    const listener = captureRunStarted();
    createIterationsMock.mockResolvedValue({ runId: "run-1", iteration: iteration(1) });
    const { result } = setup();

    await act(async () => {
      await result.current.runWorkflowWithData(dataFile("user\r\nann\r\nbob\r\n", "users.csv"));
    });

    expect(createIterationsMock).toHaveBeenCalledWith({
      workspaceId: "ws1",
      workflowId: "wf1",
      rows: [{ user: "ann" }, { user: "bob" }],
    });
    expect(result.current.currentRunId).toBe("run-1");
    expect(result.current.currentIteration).toEqual(iteration(1));

    // Iteration 1 ends; the main process starts iteration 2 and the canvas adopts it.
    const progress = onRunProgressMock.mock.calls[0]![1] as (event: { kind: string; runId: string; status: string }) => void;
    await act(async () => {
      progress({ kind: "run.finished", runId: "run-1", status: "completed" });
      listener()({ runId: "run-2", workspaceId: "ws1", workflowId: "wf1", iteration: iteration(2), startedBy: null });
    });
    expect(result.current.currentRunId).toBe("run-2");
    expect(result.current.currentIteration).toEqual(iteration(2));
  });

  it("refuses a data file it cannot read as rows, without starting a run", async () => {
    captureRunStarted();
    const { result } = setup();

    await act(async () => {
      await result.current.runWorkflowWithData(dataFile('{"not":"an array"}', "rows.json"));
    });

    expect(createIterationsMock).not.toHaveBeenCalled();
    expect(toastErrorMock).toHaveBeenCalledWith(expect.stringContaining("array of objects"));
  });

  it("announces a data run's end", async () => {
    const listener = captureRunStarted();
    setup();

    await act(async () => {
      listener()({ runId: "run-2", workspaceId: "ws1", workflowId: "wf1", iteration: { groupId: "grp", index: 2, count: 2 }, startedBy: null });
    });

    const progress = onRunProgressMock.mock.calls[0]![1] as (event: { kind: string; runId: string; status: string }) => void;
    await act(async () => {
      progress({ kind: "run.finished", runId: "run-2", status: "completed" });
    });

    expect(toastSuccessMock).toHaveBeenCalledWith(expect.stringContaining("Data run finished"));
  });

  it("stays silent about a load run's end", async () => {
    const listener = captureRunStarted();
    setup();

    await act(async () => {
      listener()({ runId: "run-2", workspaceId: "ws1", workflowId: "wf1", iteration: { groupId: "grp", index: 2, count: 2, load: true }, startedBy: null });
    });

    const progress = onRunProgressMock.mock.calls[0]![1] as (event: { kind: string; runId: string; status: string }) => void;
    await act(async () => {
      progress({ kind: "run.finished", runId: "run-2", status: "completed" });
    });

    expect(toastSuccessMock).not.toHaveBeenCalled();
  });
});

describe("useWorkflowPolling — the run gate refuses a run that reads unset values", () => {
  const missing: RunInputCheck = {
    workspaceId: "ws1",
    workflowId: "wf1",
    workflowName: "Login",
    environment: { environmentId: "env-1", name: "Dev" },
    missing: [
      { kind: "env", name: "BASE_URL", reason: "unset", storedIn: null, usedBy: [{ workflowId: "wf1", workflowName: "Login", nodeId: "http-1", nodeLabel: "Sign in" }] },
      { kind: "secret", name: "API_KEY", reason: "unset", storedIn: null, usedBy: [{ workflowId: "wf1", workflowName: "Login", nodeId: "http-1", nodeLabel: "Sign in" }] },
    ],
  };

  beforeEach(() => {
    captureRunStarted();
    defaultHistory();
    createMock.mockReset();
    createMock.mockResolvedValue({ runId: "run-1", iteration: null });
    toastErrorMock.mockReset();
    useMissingRunInputsStore.getState().close();
  });

  it("shows what is missing and starts no run", async () => {
    checkInputsMock.mockResolvedValueOnce(missing);
    const { result } = setup();

    await act(async () => {
      await result.current.runWorkflow();
    });

    await waitFor(() => expect(useMissingRunInputsStore.getState().shown).toEqual({
        refusal: { target: { kind: "workflow", name: "Login" }, checks: [missing] },
        agent: null,
      }),
    );
    expect(createMock).not.toHaveBeenCalled();
    expect(toastErrorMock).not.toHaveBeenCalled();
  });

  it("checks against the environment picked for the run", async () => {
    const { result } = renderHook(() =>
      useWorkflowPolling({
        workspaceId: "ws1",
        workflowId: "wf1",
        browser: {},
        nodes: NODES,
        edges: DEFAULT_EDGES,
        setNodes: vi.fn(),
        setEdges: vi.fn(),
        selectedEnvironment: "env-1",
      }),
    );

    await act(async () => {
      await result.current.runWorkflow();
    });

    await waitFor(() => expect(createMock).toHaveBeenCalled());
    expect(checkInputsMock).toHaveBeenLastCalledWith({ workspaceId: "ws1", workflowId: "wf1", selectedEnvironmentId: "env-1" });
  });
});

describe("useWorkflowPolling — the run gate refuses a branch that could never run", () => {
  beforeEach(() => {
    captureRunStarted();
    onRunProgressMock.mockReset();
    onRunProgressMock.mockReturnValue(() => undefined);
    defaultHistory();
    createMock.mockReset();
    createMock.mockResolvedValue({ runId: "run-1", iteration: null });
    toastErrorMock.mockReset();
  });

  function canvas(nodes: Node[], edges: EdgeInput[]) {
    const box = { nodes };
    const setNodes: SetNodes = (updater) => {
      box.nodes = updater(box.nodes);
    };
    return { box, view: setup({ nodes, edges, setNodes }) };
  }

  const start = (): Node => ({ id: "start-1", type: "start", position: { x: 0, y: 0 }, data: {} });
  const end = (): Node => ({ id: "a-end", type: "end", position: { x: 400, y: 0 }, data: {} });

  it("refuses a server-streaming edge with no handle and marks its source node", async () => {
    const nodes: Node[] = [
      start(),
      {
        id: "z-grpc",
        type: "grpc",
        position: { x: 200, y: 0 },
        data: {
          config: {
            callType: "server-streaming",
            target: "localhost:50051",
            service: "a.B",
            method: "Watch",
          },
        },
      },
      end(),
    ];
    const { box, view } = canvas(nodes, [
      { id: "e1", source: "start-1", target: "z-grpc" },
      // The edge the bug left behind: drawn against `ready`, never followed.
      { id: "e2", source: "z-grpc", target: "a-end" },
    ]);

    await act(async () => {
      await view.result.current.runWorkflow();
    });

    expect(createMock).not.toHaveBeenCalled();
    // `nodeIds` is sorted, so `a-end` comes first; the edge's source is what
    // the user has to fix.
    expect(box.nodes.find((node) => node.id === "z-grpc")?.data["invalid"]).toBe(true);
    expect(box.nodes.find((node) => node.id === "a-end")?.data["invalid"]).toBeUndefined();

    const message = toastErrorMock.mock.calls[0]?.[0] as string;
    expect(message).toContain("Run blocked: ");
    expect(message).toContain("z-grpc: An edge from a grpc stream node sets no sourceHandle");
  });

  it("refuses an assertion edge without a pass or fail handle and marks the assertion", async () => {
    const nodes: Node[] = [
      start(),
      {
        id: "http-1",
        type: "http-request",
        position: { x: 200, y: 0 },
        data: { config: { method: "GET", url: "https://example.test" } },
      },
      {
        id: "z-assert",
        type: "assertion",
        position: { x: 300, y: 0 },
        data: {
          config: {
            assertions: [{ source: "prev", path: "body.id", operator: "exists" }],
          },
        },
      },
      end(),
    ];
    const { box, view } = canvas(nodes, [
      { id: "e1", source: "start-1", target: "http-1" },
      { id: "e2", source: "http-1", target: "z-assert" },
      // No handle: the assertion's branch stops silently at run time.
      { id: "e3", source: "z-assert", target: "a-end" },
    ]);

    await act(async () => {
      await view.result.current.runWorkflow();
    });

    expect(createMock).not.toHaveBeenCalled();
    expect(box.nodes.find((node) => node.id === "z-assert")?.data["invalid"]).toBe(true);
    expect(box.nodes.find((node) => node.id === "a-end")?.data["invalid"]).toBeUndefined();

    const message = toastErrorMock.mock.calls[0]?.[0] as string;
    expect(message).toContain("z-assert: An assertion edge must use the pass or fail source handle.");
  });

  it("refuses a browser step that needs review, marks it and creates no run", async () => {
    const nodes: Node[] = [
      start(),
      {
        id: "open",
        type: "browser",
        position: { x: 100, y: 0 },
        data: { config: { action: "navigate", url: "https://example.test/" } },
      },
      {
        id: "hit",
        type: "browser",
        position: { x: 200, y: 0 },
        data: {
          config: {
            action: "needs-review",
            reason: "upload",
            locator: { kind: "label", value: "Receipt" },
          },
        },
      },
      {
        id: "saved",
        type: "browser",
        position: { x: 300, y: 0 },
        data: {
          config: {
            action: "expect-visible",
            locator: { kind: "role", role: "status", name: "Saved" },
          },
        },
      },
      end(),
    ];
    const { box, view } = canvas(nodes, [
      { id: "e1", source: "start-1", target: "open" },
      { id: "e2", source: "open", target: "hit" },
      { id: "e3", source: "hit", target: "saved" },
      { id: "e4", source: "saved", target: "a-end" },
    ]);

    await act(async () => {
      await view.result.current.runWorkflow();
    });

    expect(createMock).not.toHaveBeenCalled();
    expect(box.nodes.find((node) => node.id === "hit")?.data["invalid"]).toBe(true);
    expect(box.nodes.find((node) => node.id === "open")?.data["invalid"]).toBeUndefined();
    const message = toastErrorMock.mock.calls[0]?.[0] as string;
    expect(message).toBe("Run blocked: 1 step needs review. Repair or delete it before running.");
  });

  it("still starts a run when the only error is a missing end node", async () => {
    const nodes: Node[] = [
      start(),
      {
        id: "http-1",
        type: "http-request",
        position: { x: 200, y: 0 },
        data: { config: { method: "GET", url: "https://example.test" } },
      },
    ];
    const { view } = canvas(nodes, [{ id: "e1", source: "start-1", target: "http-1" }]);

    await act(async () => {
      await view.result.current.runWorkflow();
    });

    expect(createMock).toHaveBeenCalledTimes(1);
  });

  it("still starts a run for an assertion with no upstream response source", async () => {
    const nodes: Node[] = [
      start(),
      {
        id: "z-assert",
        type: "assertion",
        position: { x: 200, y: 0 },
        data: {
          config: {
            assertions: [{ source: "prev", path: "body.id", operator: "exists" }],
          },
        },
      },
      end(),
    ];
    const { view } = canvas(nodes, [
      { id: "e1", source: "start-1", target: "z-assert" },
      { id: "e2", source: "z-assert", target: "a-end", sourceHandle: "pass" },
    ]);

    await act(async () => {
      await view.result.current.runWorkflow();
    });

    expect(createMock).toHaveBeenCalledTimes(1);
  });
});

describe("useWorkflowPolling — steps left out of the run", () => {
  const start = (): Node => ({ id: "start-1", type: "start", position: { x: 0, y: 0 }, data: {} });
  const end = (): Node => ({ id: "end-1", type: "end", position: { x: 400, y: 0 }, data: {} });
  const request = (id: string, label: string): Node => ({
    id,
    type: "http-request",
    position: { x: 200, y: 0 },
    data: { label, config: { method: "GET", url: "https://example.test" } },
  });
  const line = { id: "start-end", source: "start-1", target: "end-1" };

  beforeEach(() => {
    captureRunStarted();
    onRunProgressMock.mockReset();
    onRunProgressMock.mockReturnValue(() => undefined);
    defaultHistory();
    createMock.mockReset();
    createMock.mockResolvedValue({ runId: "run-1", iteration: null });
    checkInputsMock.mockResolvedValue({
      workspaceId: "ws1",
      workflowId: "wf1",
      workflowName: "Garden",
      environment: null,
      missing: [],
    });
    toastWarningMock.mockReset();
    useLeftOutStepsStore.getState().close();
    useRunStatusStore.setState({ byWorkflow: {} });
  });

  it("starts no run and asks when no step is connected to Start", async () => {
    const { result } = setup({
      nodes: [start(), end(), request("req-1", "GET request")],
      edges: [line],
    });

    await act(async () => {
      await result.current.runWorkflow();
    });

    expect(createMock).not.toHaveBeenCalled();
    const shown = useLeftOutStepsStore.getState().shown;
    expect(shown?.steps).toEqual([{ id: "req-1", label: "GET request" }]);
    expect(shown?.onConnect).not.toBeNull();
  });

  it("starts the run from Run anyway", async () => {
    const { result } = setup({
      nodes: [start(), end(), request("req-1", "GET request")],
      edges: [line],
    });

    await act(async () => {
      await result.current.runWorkflow();
    });
    act(() => {
      useLeftOutStepsStore.getState().shown?.onRunAnyway();
    });

    await waitFor(() => expect(createMock).toHaveBeenCalledOnce());
  });

  it("starts a partial run and warns once with a Show that reveals the step", async () => {
    const showStep = vi.fn();
    const showStepRef = { current: showStep } as MutableRefObject<(nodeId: string) => void>;
    const { result } = setup({
      nodes: [
        start(),
        request("req-1", "GET garden"),
        request("req-2", "GET seeds"),
        end(),
      ],
      edges: [
        { id: "start-req-1", source: "start-1", target: "req-1" },
        { id: "req-1-end", source: "req-1", target: "end-1" },
      ],
      showStepRef,
    });

    await act(async () => {
      await result.current.runWorkflow();
    });

    expect(createMock).toHaveBeenCalledOnce();
    expect(
      useRunStatusStore.getState().byWorkflow["wf1"]?.leftOutSteps,
    ).toBe(1);
    expect(toastWarningMock).toHaveBeenCalledOnce();
    expect(toastWarningMock.mock.calls[0]?.[0]).toBe(
      "Skipping “GET seeds”: no connection to Start.",
    );
    const options = toastWarningMock.mock.calls[0]?.[1] as {
      id: string;
      action: { label: string; onClick: () => void };
    };
    expect(options.id).toBe("run-left-out:wf1");
    expect(options.action.label).toBe("Show");
    options.action.onClick();
    expect(showStep).toHaveBeenCalledWith("req-2");
  });

  it("connects the one clear place in one change that one undo takes back", async () => {
    const oldEdges: Edge[] = [{ ...line, type: "custom" }];
    const box = { edges: oldEdges };
    const setEdges: SetEdges = (updater) => {
      box.edges = updater(box.edges);
    };
    const nodes = [start(), end(), request("req-1", "GET request")];
    const { result } = setup({ nodes, edges: oldEdges, setEdges });

    await act(async () => {
      await result.current.runWorkflow();
    });
    const shown = useLeftOutStepsStore.getState().shown;
    expect(shown?.onConnect).not.toBeNull();
    act(() => {
      shown?.onConnect?.();
    });

    expect(
      box.edges.map((edge) => [edge.source, edge.target]),
    ).toEqual([
      ["start-1", "req-1"],
      ["req-1", "end-1"],
    ]);
    expect(createMock).not.toHaveBeenCalled();

    const before = recordCanvasHistory(
      [],
      -1,
      null,
      captureCanvasHistory(nodes as unknown as CanvasNode[], oldEdges as unknown as CanvasEdge[], {}, {}, null),
    );
    const after = recordCanvasHistory(
      before.entries,
      before.index,
      before.sig,
      captureCanvasHistory(nodes as unknown as CanvasNode[], box.edges as unknown as CanvasEdge[], {}, {}, null),
    );
    expect(after.index).toBe(1);
    expect(
      after.entries[0]?.edges.map((edge) => [edge.source, edge.target]),
    ).toEqual([["start-1", "end-1"]]);
  });
});

describe("useWorkflowPolling — compared config of a stored run", () => {
  const config = {
    assertions: [
      {
        source: "prev",
        path: "response.body.name",
        operator: "equals",
        expectedValue: "Rose",
      },
    ],
  };
  const node = {
    id: "http-1",
    type: "http-request",
    position: { x: 0, y: 0 },
    data: { config },
  } as Node;

  function openTab(rev: number, dirty = false): void {
    useTabStore.setState({
      tabs: [
        {
          id: "wf1",
          workflowId: "wf1",
          workspaceId: "ws1",
          name: "wf1",
          workflow: { rev },
          isDirty: dirty,
        },
      ],
      activeTabIdByWorkspace: { ws1: "wf1" },
    } as never);
  }

  function fullRun(workflowRev: number) {
    return {
      runId: "run-1",
      workflowRev,
      nodeStatuses: { "http-1": "failed" },
      results: [
        {
          nodeId: "http-1",
          status: "failed",
          duration: 1,
          response: { statusCode: 200, headers: {}, body: { name: "Ivy" } },
        },
      ],
      resolvedSecrets: [],
    };
  }

  beforeEach(() => {
    captureRunStarted();
    defaultHistory();
    onRunProgressMock.mockReturnValue(() => undefined);
    useTabStore.setState({ tabs: [], activeTabIdByWorkspace: {} } as never);
  });

  afterEach(() => {
    useTabStore.setState({ tabs: [], activeTabIdByWorkspace: {} } as never);
  });

  async function load(workflowRev: number, rev: number, dirty = false) {
    const { apiweave } = await import("../utils/apiweaveClient");
    vi.mocked(apiweave.runs.get).mockResolvedValueOnce(
      fullRun(workflowRev) as never,
    );
    openTab(rev, dirty);
    const box = { nodes: [node] };
    const { result } = setup({
      nodes: [node],
      edges: [],
      setNodes: (updater) => {
        box.nodes = updater(box.nodes);
      },
    });
    await act(async () => {
      await result.current.loadHistoricalRun({ runId: "run-1" });
    });
    return box.nodes.find((item) => item.id === "http-1")?.data
      .executionResult;
  }

  it.each([
    ["the steps on the screen are the saved ones", false, config],
    ["they have unsaved changes", true, undefined],
  ])("of a run that somebody else started, when %s", async (_when, dirty, want) => {
    const { apiweave } = await import("../utils/apiweaveClient");
    vi.mocked(apiweave.runs.get).mockResolvedValueOnce(fullRun(2) as never);
    onRunProgressMock.mockReset();
    onRunProgressMock.mockReturnValue(() => undefined);
    const listener = captureRunStarted();
    openTab(2, dirty);
    const box = { nodes: [node] };
    setup({
      nodes: [node],
      edges: [],
      setNodes: (updater) => {
        box.nodes = updater(box.nodes);
      },
    });
    await act(async () => {
      listener()({ runId: "run-1", workspaceId: "ws1", workflowId: "wf1", iteration: null, startedBy: null });
    });
    const progress = onRunProgressMock.mock.calls[0]![1] as (event: unknown) => void;
    await act(async () => {
      progress({ kind: "run.finished", runId: "run-1", status: "failed" });
    });
    const shown = () => box.nodes[0]?.data.executionResult;
    await waitFor(() => expect(shown()).toMatchObject({ response: { body: { name: "Ivy" } } }));
    expect(comparedConfigOf(shown())).toBe(want);
  });

  it("remembers the config for a stored run of the same revision on a clean canvas", async () => {
    expect(comparedConfigOf(await load(2, 2))).toBe(config);
  });

  it("remembers nothing for a stored run of an older revision", async () => {
    expect(comparedConfigOf(await load(1, 2))).toBeUndefined();
  });

  it("remembers nothing while the canvas has unsaved changes", async () => {
    expect(comparedConfigOf(await load(2, 2, true))).toBeUndefined();
  });
});

describe("useWorkflowPolling — rerunning part of a workflow", () => {
  beforeEach(() => {
    captureRunStarted();
    onRunProgressMock.mockReset();
    onRunProgressMock.mockReturnValue(() => undefined);
    defaultHistory();
    createMock.mockReset();
    createMock.mockResolvedValue({ runId: "rerun-1", iteration: null });
    failedRun.value = {
      runId: "failed-1",
      status: "failed",
      failedNodes: ["http-1"],
    };
  });

  it("runs from a node, reusing the latest run unless told which", async () => {
    const { result } = setup();

    await act(async () => {
      result.current.runFromNode("http-1");
    });
    await waitFor(() =>
      expect(createMock).toHaveBeenCalledWith({ workspaceId: "ws1", workflowId: "wf1", resume: { nodeId: "http-1" } }),
    );
    expect(result.current.currentRunId).toBe("rerun-1");
  });

  it("offers the latest failed run's failed steps by label and reruns them from that run", async () => {
    const { result } = setup();
    await waitFor(() =>
      expect(result.current.resumeOptions).toEqual([{ nodeId: "http-1", label: "Get user", type: "http-request" }]),
    );

    await act(async () => {
      result.current.rerunFailed();
    });
    await waitFor(() =>
      expect(createMock).toHaveBeenCalledWith({ workspaceId: "ws1", workflowId: "wf1", resume: { fromRunId: "failed-1" } }),
    );
  });

  it("offers no failed-step menu when there is no failed run", async () => {
    let settleFailed: () => void = () => {};
    historyMock.mockImplementation((input: { status?: string }) => {
      if (input.status !== "failed") {
        return Promise.resolve({ items: [], nextCursor: null });
      }
      return new Promise<HistoryPage>((resolve) => {
        settleFailed = () => resolve({ items: [], nextCursor: null });
      });
    });
    const { result } = setup();

    await waitFor(() => expect(result.current.isResumeLoading).toBe(true));
    await act(async () => {
      settleFailed();
    });
    await waitFor(() => expect(result.current.isResumeLoading).toBe(false));
    expect(result.current.resumeOptions).toEqual([]);
    expect(result.current.resumeSourceRunId).toBeNull();
  });
});
