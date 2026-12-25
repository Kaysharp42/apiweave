import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import type { BrowserRecordingEvent } from "@shared/types/BrowserRecordingEvent";
import type { BrowserRerecordScope } from "@shared/types/BrowserRerecordScope";
import type { RecordedBrowserStep } from "@shared/types/RecordedBrowserStep";
import type { BrowserRecordingResume } from "@shared/types/BrowserRecordingResume";
import type { BrowserRecordingStatus } from "@shared/types/BrowserRecordingStatus";
import type { BrowserLocator } from "@shared/types/BrowserLocator";
import { browser } from "../utils/apiweaveClient";
import { useBrowserRecordingStore } from "./BrowserRecordingStore";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), info: vi.fn(), warning: vi.fn(), error: vi.fn() } }));
vi.mock("../utils/apiweaveClient", () => ({
  browser: { startRecording: vi.fn(), stopRecording: vi.fn(), recordingStatus: vi.fn(), onRecording: vi.fn(), ackRecording: vi.fn(), discardRecording: vi.fn(), repickElement: vi.fn(), rerecordFrom: vi.fn(), recordAfter: vi.fn() },
}));

const request = { workspaceId: "ws", workflowId: "wf", environmentId: null, anchorId: "start-1", startUrl: "https://dev.test/" };
const STATUS: BrowserRecordingStatus = { recordingId: "recording-1", workspaceId: "ws", workflowId: "wf", operation: "record" };
let emit: (event: BrowserRecordingEvent) => void = () => undefined;

const step = (stepId: string, url: string, seq = 1): BrowserRecordingEvent => ({
  kind: "step",
  recordingId: "recording-1",
  workflowId: "wf",
  seq,
  step: { stepId, config: { action: "navigate", url } },
});

describe("useBrowserRecordingStore", () => {
  beforeEach(() => {
    vi.mocked(browser.onRecording).mockImplementation((callback) => {
      emit = callback;
      return () => undefined;
    });
    vi.mocked(browser.recordingStatus).mockResolvedValue(null);
    vi.mocked(browser.startRecording).mockResolvedValue(STATUS);
    vi.mocked(browser.stopRecording).mockResolvedValue(undefined);
    useBrowserRecordingStore.setState({ phase: "idle", stopping: false, operation: "record", workspaceId: null, workflowId: null, nodeId: null, recordingId: null, anchorId: null, frameId: null, frameLabel: "Recording", rerecordScope: null, steps: [], placedSteps: [], picked: null, lastSeq: 0, appliedSeq: 0, placedSeq: 0, ackedSeq: 0, acknowledgedStepIds: [], resyncPending: false, stepSeqById: {} });
  });

  it("starts, collects steps in arrival order with their latest config, and ends", async () => {
    const store = useBrowserRecordingStore.getState();
    await store.start(request, "Recording");
    expect(browser.startRecording).toHaveBeenCalledWith(request);
    expect(useBrowserRecordingStore.getState()).toMatchObject({ phase: "recording", recordingId: "recording-1", anchorId: "start-1" });

    emit(step("a", "https://dev.test/", 1));
    emit(step("b", "https://dev.test/x", 2));
    emit(step("a", "https://dev.test/login", 3));
    expect(useBrowserRecordingStore.getState().steps.map((s) => [s.stepId, s.config])).toEqual([
      ["a", { action: "navigate", url: "https://dev.test/login" }],
      ["b", { action: "navigate", url: "https://dev.test/x" }],
    ]);

    emit({ kind: "warning", recordingId: "recording-1", workflowId: "wf", message: "popup" });
    expect(toast.warning).toHaveBeenCalledWith("popup", expect.anything());

    await useBrowserRecordingStore.getState().stop();
    expect(useBrowserRecordingStore.getState()).toMatchObject({ phase: "recording", stopping: true });
    emit({ kind: "ended", recordingId: "recording-1", workflowId: "wf", lastSeq: 3 });
    expect(useBrowserRecordingStore.getState()).toMatchObject({ phase: "idle", stopping: false, recordingId: "recording-1" });
    expect(toast.success).toHaveBeenCalledWith("Recorded 2 steps");
    // The steps stay for a canvas that has not placed them yet.
    expect(useBrowserRecordingStore.getState().steps).toHaveLength(2);
  });

  it("keeps a step that arrives before the start has answered", async () => {
    let answer: (value: BrowserRecordingStatus) => void = () => undefined;
    vi.mocked(browser.startRecording).mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const starting = useBrowserRecordingStore.getState().start(request, "Recording");
    emit(step("a", "https://dev.test/"));
    answer(STATUS);
    await starting;
    expect(useBrowserRecordingStore.getState()).toMatchObject({ phase: "recording", recordingId: "recording-1" });
    expect(useBrowserRecordingStore.getState().steps).toHaveLength(1);
  });

  it("ignores events for another workflow or another recording", async () => {
    await useBrowserRecordingStore.getState().start(request, "Recording");
    emit({ ...step("a", "https://dev.test/"), workflowId: "other" });
    emit({ ...step("b", "https://dev.test/"), recordingId: "recording-0" });
    expect(useBrowserRecordingStore.getState().steps).toEqual([]);
  });

  it("returns to idle and says why when the browser cannot start", async () => {
    vi.mocked(browser.startRecording).mockRejectedValue(new Error("The recording could not start: Microsoft Edge was not found on this machine."));
    await useBrowserRecordingStore.getState().start(request, "Recording");
    expect(useBrowserRecordingStore.getState().phase).toBe("idle");
    expect(toast.error).toHaveBeenCalledWith("The recording could not start: Microsoft Edge was not found on this machine.");
  });

  it("keeps what the canvas placed for a later mount, and clears it when another recording starts", async () => {
    await useBrowserRecordingStore.getState().start(request, "Recording");
    emit(step("a", "https://dev.test/"));
    const placed = useBrowserRecordingStore.getState().steps;
    useBrowserRecordingStore.getState().setPlaced(placed);

    emit({ kind: "ended", recordingId: "recording-1", workflowId: "wf", lastSeq: 1 });
    // A canvas that mounts after the end still sees what was placed, so it does not place it again.
    expect(useBrowserRecordingStore.getState()).toMatchObject({ phase: "idle", placedSteps: placed });

    useBrowserRecordingStore.getState().setAcked(1);
    await useBrowserRecordingStore.getState().start(request, "Recording");
    expect(useBrowserRecordingStore.getState()).toMatchObject({ steps: [], placedSteps: [] });
  });
});

describe("useBrowserRecordingStore re-pick and re-record", () => {
  const replayRequest = { workspaceId: "ws", workflowId: "wf", environmentId: null, nodeId: "delete" };
  const replayed: BrowserRecordingEvent = { kind: "replayed", recordingId: "recording-2", workflowId: "wf" };
  const ended: BrowserRecordingEvent = { kind: "ended", recordingId: "recording-2", workflowId: "wf", lastSeq: 0 };
  const locator: BrowserLocator = { kind: "role", role: "button", name: "Remove" };
  const picked: BrowserRecordingEvent = { kind: "picked", recordingId: "recording-2", workflowId: "wf", nodeId: "delete", locator };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(browser.onRecording).mockImplementation((callback) => {
      emit = callback;
      return () => undefined;
    });
    vi.mocked(browser.stopRecording).mockResolvedValue(undefined);
    useBrowserRecordingStore.setState({ phase: "idle", stopping: false, operation: "record", workspaceId: null, workflowId: null, nodeId: null, recordingId: null, anchorId: null, frameId: null, frameLabel: "Recording", rerecordScope: null, steps: [], placedSteps: [], picked: null, lastSeq: 0, appliedSeq: 0, placedSeq: 0, ackedSeq: 0, acknowledgedStepIds: [], resyncPending: false, stepSeqById: {} });
  });

  it("re-picks: replaying, then picking, then holds the element for the canvas, and says nothing itself", async () => {
    let answer: () => void = () => undefined;
    vi.mocked(browser.repickElement).mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const repicking = useBrowserRecordingStore.getState().repick(replayRequest);
    expect(useBrowserRecordingStore.getState()).toMatchObject({ phase: "replaying", operation: "repick", nodeId: "delete" });
    emit(replayed);
    expect(useBrowserRecordingStore.getState().phase).toBe("picking");
    emit(picked);
    expect(useBrowserRecordingStore.getState().picked).toEqual({ workflowId: "wf", nodeId: "delete", locator });
    emit(ended);
    answer();
    await expect(repicking).resolves.toBeUndefined();
    expect(useBrowserRecordingStore.getState()).toMatchObject({ phase: "idle", picked: { nodeId: "delete", locator } });
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalled();
  });

  it("takes the held element once, so only one canvas applies it", async () => {
    await useBrowserRecordingStore.getState().repick(replayRequest);
    emit(picked);
    const expected = { workflowId: "wf", nodeId: "delete", locator };
    expect(useBrowserRecordingStore.getState().takePicked()).toEqual(expected);
    expect(useBrowserRecordingStore.getState().picked).toBeNull();
    expect(useBrowserRecordingStore.getState().takePicked()).toBeNull();
  });

  it("accepts a re-pick's element after a reload, when the status put the store back in picking", async () => {
    await useBrowserRecordingStore.getState().repick(replayRequest);
    // A reloaded renderer restores the slot from `recordingStatus()`, then the event lands.
    useBrowserRecordingStore.setState({ phase: "picking", operation: "repick", nodeId: "delete", workflowId: "wf", recordingId: "recording-2" });
    emit(picked);
    expect(useBrowserRecordingStore.getState().picked).toEqual({ workflowId: "wf", nodeId: "delete", locator });
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("ignores an element picked for another workflow or another recording", async () => {
    let answer: () => void = () => undefined;
    vi.mocked(browser.repickElement).mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const repicking = useBrowserRecordingStore.getState().repick(replayRequest);
    emit(replayed);
    emit({ ...picked, workflowId: "other" });
    emit({ ...picked, recordingId: "recording-1" });
    expect(useBrowserRecordingStore.getState().picked).toBeNull();
    answer();
    await repicking;
  });

  it("drops an element nobody applied when the next operation starts", async () => {
    await useBrowserRecordingStore.getState().repick(replayRequest);
    emit(picked);
    expect(useBrowserRecordingStore.getState().picked).not.toBeNull();
    await useBrowserRecordingStore.getState().start(request, "Recording");
    expect(useBrowserRecordingStore.getState().picked).toBeNull();
  });

  it("says why a re-pick failed, and is idle again", async () => {
    vi.mocked(browser.repickElement).mockRejectedValue(new Error("The steps before this one did not pass."));
    await expect(useBrowserRecordingStore.getState().repick(replayRequest)).resolves.toBeUndefined();
    expect(toast.error).toHaveBeenCalledWith("The steps before this one did not pass.");
    expect(useBrowserRecordingStore.getState().phase).toBe("idle");
  });

  it("stops a replay rather than a recording: the phase stays, and Stop is not offered twice", async () => {
    vi.mocked(browser.repickElement).mockReturnValue(new Promise(() => undefined));
    void useBrowserRecordingStore.getState().repick(replayRequest);
    await useBrowserRecordingStore.getState().stop();
    expect(useBrowserRecordingStore.getState()).toMatchObject({ phase: "replaying", stopping: true });
    await useBrowserRecordingStore.getState().stop();
    expect(browser.stopRecording).toHaveBeenCalledOnce();
  });

  it("re-records: replaying, then recording the steps that replace the step", async () => {
    vi.mocked(browser.rerecordFrom).mockImplementation(async () => {
      emit(replayed);
      return { recordingId: "recording-2", workspaceId: "ws", workflowId: "wf", operation: "rerecord", nodeId: "delete" };
    });
    await useBrowserRecordingStore.getState().rerecord(replayRequest, "Re-recorded");
    expect(useBrowserRecordingStore.getState()).toMatchObject({
      phase: "recording",
      operation: "rerecord",
      nodeId: "delete",
      recordingId: "recording-2",
      anchorId: null,
      frameLabel: "Re-recorded",
    });
    emit({ ...step("browser-2-1", "https://dev.test/"), recordingId: "recording-2" });
    emit(ended);
    expect(toast.success).toHaveBeenCalledWith("Recorded 1 step");
  });

  it("records after a step: its step is the anchor from the start, and nothing is replaced", async () => {
    vi.mocked(browser.recordAfter).mockImplementation(async () => {
      emit(replayed);
      return { recordingId: "recording-2", workspaceId: "ws", workflowId: "wf", operation: "record-after", nodeId: "delete" };
    });
    await useBrowserRecordingStore.getState().recordAfter(replayRequest, "Recording today");
    expect(browser.recordAfter).toHaveBeenCalledWith(replayRequest);
    expect(useBrowserRecordingStore.getState()).toMatchObject({
      phase: "recording",
      operation: "record-after",
      nodeId: "delete",
      recordingId: "recording-2",
      anchorId: "delete",
      frameId: null,
      frameLabel: "Recording today",
    });
    emit({ ...step("browser-2-1", "https://dev.test/"), recordingId: "recording-2" });
    emit(ended);
    expect(toast.success).toHaveBeenCalledWith("Recorded 1 step");
  });

  it("says the steps are unchanged when a record-after records nothing", async () => {
    vi.mocked(browser.recordAfter).mockImplementation(async () => {
      emit(replayed);
      return { recordingId: "recording-2", workspaceId: "ws", workflowId: "wf", operation: "record-after", nodeId: "delete" };
    });
    await useBrowserRecordingStore.getState().recordAfter(replayRequest, "Recording today");
    emit(ended);
    expect(toast.info).toHaveBeenCalledWith("Nothing was recorded, so the steps are unchanged");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("says why a record-after could not start, and frees the slot", async () => {
    vi.mocked(browser.recordAfter).mockRejectedValue(new Error("No browser step up to this one opens a page"));
    await useBrowserRecordingStore.getState().recordAfter(replayRequest, "Recording today");
    expect(useBrowserRecordingStore.getState().phase).toBe("idle");
    expect(toast.error).toHaveBeenCalledWith("No browser step up to this one opens a page");
  });

  it("stops a re-record during its replay, and says the steps are unchanged", async () => {
    vi.mocked(browser.rerecordFrom).mockResolvedValue(null);
    const rerecording = useBrowserRecordingStore.getState().rerecord(replayRequest, "Re-recorded");
    await useBrowserRecordingStore.getState().stop();
    expect(browser.stopRecording).toHaveBeenCalledOnce();
    emit(ended);
    await rerecording;
    expect(useBrowserRecordingStore.getState().phase).toBe("idle");
    expect(toast.info).toHaveBeenCalledWith("Nothing was re-recorded, so the steps are unchanged");
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe("BrowserRecordingStore resync and claim guard", () => {
  it("D3: resyncs on a sequence gap, merges missing steps in order, and ignores duplicate sequence numbers", async () => {
    vi.resetModules();
    const client = await import("../utils/apiweaveClient");
    const { useBrowserRecordingStore: store } = await import("./BrowserRecordingStore");
    let emit: (event: BrowserRecordingEvent) => void = () => undefined;
    vi.mocked(client.browser.onRecording).mockImplementation((callback) => {
      emit = callback;
      return () => undefined;
    });
    const status: BrowserRecordingStatus = { recordingId: "recording-9", workspaceId: "ws", workflowId: "wf", operation: "record" };
    vi.mocked(client.browser.startRecording).mockResolvedValue(status);
    const first = { stepId: "a", config: { action: "navigate" as const, url: "https://dev.test/a" } };
    const second = { stepId: "b", config: { action: "navigate" as const, url: "https://dev.test/b" } };
    const third = { stepId: "c", config: { action: "navigate" as const, url: "https://dev.test/c" } };
    const fourth = { stepId: "d", config: { action: "navigate" as const, url: "https://dev.test/d" } };
    vi.mocked(client.browser.recordingStatus)
      .mockResolvedValueOnce(null)
      .mockResolvedValue({
        status,
        active: true,
        lastSeq: 4,
        acknowledgedStepIds: [],
        steps: [
          { seq: 1, step: first },
          { seq: 2, step: second },
          { seq: 3, step: third },
          { seq: 4, step: fourth },
        ],
      });
    await store.getState().start(request, "Recording");
    vi.mocked(client.browser.recordingStatus).mockClear();
    emit({ kind: "step", recordingId: "recording-9", workflowId: "wf", seq: 1, step: first });
    emit({ kind: "step", recordingId: "recording-9", workflowId: "wf", seq: 2, step: second });
    emit({ kind: "step", recordingId: "recording-9", workflowId: "wf", seq: 4, step: fourth });
    await vi.waitFor(() => expect(client.browser.recordingStatus).toHaveBeenCalledTimes(1));
    await vi.waitFor(() =>
      expect(store.getState().steps.map((s) => s.stepId)).toEqual(["a", "b", "c", "d"]),
    );
    emit({ kind: "step", recordingId: "recording-9", workflowId: "wf", seq: 2, step: second });
    expect(store.getState().steps.map((s) => s.stepId)).toEqual(["a", "b", "c", "d"]);
    expect(client.browser.recordingStatus).toHaveBeenCalledTimes(1);
  });

  it("D6: refuses a new recording while the last recording has unacknowledged steps", async () => {
    vi.resetModules();
    const client = await import("../utils/apiweaveClient");
    const storeModule = await import("./BrowserRecordingStore");
    const sonner = await import("sonner");
    let emit: (event: BrowserRecordingEvent) => void = () => undefined;
    vi.mocked(client.browser.onRecording).mockImplementation((callback) => {
      emit = callback;
      return () => undefined;
    });
    const status: BrowserRecordingStatus = { recordingId: "recording-1", workspaceId: "ws", workflowId: "wf", operation: "record" };
    vi.mocked(client.browser.startRecording).mockResolvedValue(status);
    vi.mocked(client.browser.stopRecording).mockResolvedValue(undefined);
    vi.mocked(client.browser.recordingStatus).mockResolvedValue(null);
    const store = storeModule.useBrowserRecordingStore;
    await store.getState().start(request, "Recording");
    emit({ kind: "step", recordingId: "recording-1", workflowId: "wf", seq: 1, step: { stepId: "a", config: { action: "navigate", url: "https://dev.test/" } } });
    emit({ kind: "ended", recordingId: "recording-1", workflowId: "wf", lastSeq: 1 });
    vi.mocked(client.browser.startRecording).mockClear();
    vi.mocked(sonner.toast.error).mockClear();
    vi.mocked(client.browser.recordingStatus).mockResolvedValue({
      status,
      active: false,
      lastSeq: 1,
      acknowledgedStepIds: [],
      steps: [{ seq: 1, step: { stepId: "a", config: { action: "navigate" as const, url: "https://dev.test/" } } }],
    });

    await store.getState().start(request, "Recording");

    expect(sonner.toast.error).toHaveBeenCalled();
    expect(client.browser.startRecording).not.toHaveBeenCalled();
    expect(store.getState()).toMatchObject({ phase: "idle", workflowId: "wf", recordingId: "recording-1" });
    expect(store.getState().steps.map((s) => s.stepId)).toEqual(["a"]);
  });
});

describe("BrowserRecordingStore B1/B2 resync and claim guards", () => {
  const status: BrowserRecordingStatus = { recordingId: "recording-1", workspaceId: "ws", workflowId: "wf", operation: "record" };
  const first = { stepId: "a", config: { action: "navigate" as const, url: "https://dev.test/a" } };
  const second = { stepId: "b", config: { action: "navigate" as const, url: "https://dev.test/b" } };
  const third = { stepId: "c", config: { action: "navigate" as const, url: "https://dev.test/c" } };
  const fourth = { stepId: "d", config: { action: "navigate" as const, url: "https://dev.test/d" } };
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  };

  async function endedUnacked() {
    vi.resetModules();
    const client = await import("../utils/apiweaveClient");
    const storeModule = await import("./BrowserRecordingStore");
    const sonner = await import("sonner");
    let emit: (event: BrowserRecordingEvent) => void = () => undefined;
    vi.mocked(client.browser.onRecording).mockImplementation((callback) => {
      emit = callback;
      return () => undefined;
    });
    vi.mocked(client.browser.recordingStatus).mockResolvedValue(null);
    vi.mocked(client.browser.startRecording).mockResolvedValue(status);
    vi.mocked(client.browser.stopRecording).mockResolvedValue(undefined);
    const store = storeModule.useBrowserRecordingStore;
    await store.getState().start(request, "Recording");
    await flush();
    emit({ kind: "step", recordingId: "recording-1", workflowId: "wf", seq: 1, step: first });
    emit({ kind: "ended", recordingId: "recording-1", workflowId: "wf", lastSeq: 1 });
    vi.mocked(client.browser.startRecording).mockClear();
    vi.mocked(client.browser.recordingStatus).mockClear();
    vi.mocked(sonner.toast.error).mockClear();
    return { client, store, sonner, emit };
  }

  it("B2: blocks a valid unsettled workflow and checks main once without clearing its steps", async () => {
    const { client, store, sonner } = await endedUnacked();
    vi.mocked(client.browser.recordingStatus).mockResolvedValue({
      status,
      active: false,
      lastSeq: 1,
      acknowledgedStepIds: [],
      steps: [{ seq: 1, step: first }],
    });

    await store.getState().start(request, "Recording");

    expect(client.browser.recordingStatus).toHaveBeenCalledTimes(1);
    expect(client.browser.startRecording).not.toHaveBeenCalled();
    expect(sonner.toast.error).toHaveBeenCalled();
    expect(store.getState().steps.map((entry) => entry.stepId)).toEqual(["a"]);
  });

  it("B2: a deleted workflow's authoritative null clears stale steps and starts without reload", async () => {
    const { client, store, sonner } = await endedUnacked();
    vi.mocked(client.browser.recordingStatus).mockResolvedValue(null);

    await store.getState().start(request, "Recording");

    expect(client.browser.recordingStatus).toHaveBeenCalledTimes(1);
    expect(client.browser.startRecording).toHaveBeenCalledTimes(1);
    expect(sonner.toast.error).not.toHaveBeenCalled();
    expect(store.getState().steps).toEqual([]);
    expect(store.getState().placedSteps).toEqual([]);
    expect(store.getState()).toMatchObject({ lastSeq: 0, ackedSeq: 0 });
  });

  it("B2: a rejected status check keeps unsaved steps and allows a later recovery", async () => {
    const { client, store, sonner } = await endedUnacked();
    vi.mocked(client.browser.recordingStatus).mockRejectedValueOnce(new Error("offline"));

    await store.getState().start(request, "Recording");

    expect(client.browser.startRecording).not.toHaveBeenCalled();
    expect(sonner.toast.error).toHaveBeenCalled();
    expect(store.getState().steps.map((entry) => entry.stepId)).toEqual(["a"]);

    vi.mocked(client.browser.recordingStatus).mockResolvedValue(null);
    await store.getState().start(request, "Recording");
    expect(client.browser.startRecording).toHaveBeenCalledTimes(1);
    expect(store.getState().steps).toEqual([]);
  });

  it("B2: state changed during a stale null check is not discarded and the check does not loop", async () => {
    const { client, store, emit } = await endedUnacked();
    let resolveStatus: (value: BrowserRecordingResume | null) => void = () => undefined;
    vi.mocked(client.browser.recordingStatus).mockReturnValueOnce(
      new Promise((resolve) => (resolveStatus = resolve)),
    );

    const starting = store.getState().start(request, "Recording");
    await flush();
    expect(client.browser.recordingStatus).toHaveBeenCalledTimes(1);
    emit({ kind: "step", recordingId: "recording-1", workflowId: "wf", seq: 2, step: second });
    expect(store.getState().steps.map((entry) => entry.stepId)).toEqual(["a", "b"]);

    resolveStatus(null);
    await starting;

    expect(client.browser.recordingStatus).toHaveBeenCalledTimes(1);
    expect(client.browser.startRecording).not.toHaveBeenCalled();
    expect(store.getState().steps.map((entry) => entry.stepId)).toEqual(["a", "b"]);

    vi.mocked(client.browser.recordingStatus).mockResolvedValue(null);
    await store.getState().start(request, "Recording");
    expect(client.browser.startRecording).toHaveBeenCalledTimes(1);
    expect(store.getState().steps).toEqual([]);
  });

  it("B1: bounds retries when a resync rejects with a buffered gap and recovers on a later event", async () => {
    vi.resetModules();
    const client = await import("../utils/apiweaveClient");
    const storeModule = await import("./BrowserRecordingStore");
    let emit: (event: BrowserRecordingEvent) => void = () => undefined;
    vi.mocked(client.browser.onRecording).mockImplementation((callback) => {
      emit = callback;
      return () => undefined;
    });
    vi.mocked(client.browser.recordingStatus).mockResolvedValueOnce(null);
    vi.mocked(client.browser.startRecording).mockResolvedValue(status);
    vi.mocked(client.browser.stopRecording).mockResolvedValue(undefined);
    const store = storeModule.useBrowserRecordingStore;
    await store.getState().start(request, "Recording");
    await flush();
    vi.mocked(client.browser.recordingStatus).mockClear();

    let attempts = 0;
    vi.mocked(client.browser.recordingStatus).mockImplementation(() => {
      attempts++;
      if (attempts <= 10) return Promise.reject(new Error("status failed"));
      return new Promise<BrowserRecordingResume | null>(() => undefined);
    });
    emit({ kind: "step", recordingId: "recording-1", workflowId: "wf", seq: 1, step: first });
    emit({ kind: "step", recordingId: "recording-1", workflowId: "wf", seq: 3, step: third });
    await flush();

    expect(attempts).toBeGreaterThanOrEqual(1);
    expect(attempts).toBeLessThanOrEqual(3);
    expect(store.getState().steps.map((entry) => entry.stepId)).toEqual(["a"]);

    vi.mocked(client.browser.recordingStatus).mockResolvedValue({
      status,
      active: true,
      lastSeq: 4,
      acknowledgedStepIds: [],
      steps: [
        { seq: 2, step: second },
        { seq: 3, step: third },
        { seq: 4, step: fourth },
      ],
    });
    emit({ kind: "step", recordingId: "recording-1", workflowId: "wf", seq: 4, step: fourth });
    await vi.waitFor(() =>
      expect(store.getState().steps.map((entry) => entry.stepId)).toEqual(["a", "b", "c", "d"]),
    );
  });

  it("B1: bounds retries on null and stale snapshots without losing the buffered gap", async () => {
    vi.resetModules();
    const client = await import("../utils/apiweaveClient");
    const storeModule = await import("./BrowserRecordingStore");
    let emit: (event: BrowserRecordingEvent) => void = () => undefined;
    vi.mocked(client.browser.onRecording).mockImplementation((callback) => {
      emit = callback;
      return () => undefined;
    });
    vi.mocked(client.browser.recordingStatus).mockResolvedValueOnce(null);
    vi.mocked(client.browser.startRecording).mockResolvedValue(status);
    vi.mocked(client.browser.stopRecording).mockResolvedValue(undefined);
    const store = storeModule.useBrowserRecordingStore;
    await store.getState().start(request, "Recording");
    await flush();
    vi.mocked(client.browser.recordingStatus).mockClear();

    let attempts = 0;
    vi.mocked(client.browser.recordingStatus).mockImplementation(() => {
      attempts++;
      if (attempts <= 10) {
        return Promise.resolve({
          status,
          active: true,
          lastSeq: 1,
          acknowledgedStepIds: [],
          steps: [{ seq: 1, step: first }],
        });
      }
      return new Promise<BrowserRecordingResume | null>(() => undefined);
    });
    emit({ kind: "step", recordingId: "recording-1", workflowId: "wf", seq: 1, step: first });
    emit({ kind: "step", recordingId: "recording-1", workflowId: "wf", seq: 3, step: third });
    await flush();

    expect(attempts).toBeGreaterThanOrEqual(1);
    expect(attempts).toBeLessThanOrEqual(3);
    expect(store.getState().steps.map((entry) => entry.stepId)).toEqual(["a"]);

    vi.mocked(client.browser.recordingStatus).mockResolvedValue({
      status,
      active: true,
      lastSeq: 4,
      acknowledgedStepIds: [],
      steps: [
        { seq: 2, step: second },
        { seq: 3, step: third },
        { seq: 4, step: fourth },
      ],
    });
    emit({ kind: "step", recordingId: "recording-1", workflowId: "wf", seq: 4, step: fourth });
    await vi.waitFor(() =>
      expect(store.getState().steps.map((entry) => entry.stepId)).toEqual(["a", "b", "c", "d"]),
    );
  });
});

describe("BrowserRecordingStore explicit discard", () => {
  const status: BrowserRecordingStatus = { recordingId: "recording-1", workspaceId: "ws", workflowId: "wf", operation: "record" };
  const recorded = { stepId: "browser-1-1", config: { action: "navigate" as const, url: "https://dev.test/" } };
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  };

  async function subscribedStore() {
    vi.resetModules();
    const client = await import("../utils/apiweaveClient");
    const storeModule = await import("./BrowserRecordingStore");
    const sonner = await import("sonner");
    let emit: (event: BrowserRecordingEvent) => void = () => undefined;
    vi.mocked(client.browser.onRecording).mockImplementation((callback) => {
      emit = callback;
      return () => undefined;
    });
    vi.mocked(client.browser.recordingStatus).mockResolvedValue(null);
    storeModule.subscribeToRecording();
    await flush();
    return { client, storeModule, store: storeModule.useBrowserRecordingStore, sonner, emit };
  }

  function recordingState(workspaceId: string, workflowId: string, recordingId = "recording-1") {
    return {
      phase: "recording" as const,
      stopping: false,
      operation: "record" as const,
      workspaceId,
      workflowId,
      nodeId: null,
      recordingId,
      anchorId: "start-1",
      frameId: null,
      frameLabel: "Recording",
      rerecordScope: null,
      acknowledgedStepIds: [],
      steps: [recorded],
      placedSteps: [recorded],
      picked: null,
      lastSeq: 1,
      appliedSeq: 1,
      placedSeq: 1,
      ackedSeq: 0,
      resyncPending: false,
      stepSeqById: { [recorded.stepId]: 1 },
    };
  }

  it("resets the matching slot to fresh idle and ignores late steps and end announcements", async () => {
    const { client, store, sonner, emit } = await subscribedStore();
    vi.mocked(client.browser.discardRecording).mockResolvedValue(undefined);
    store.setState({
      ...recordingState("ws", "wf"),
      stopping: true,
      picked: { workflowId: "wf", nodeId: "n1", locator: { kind: "role", role: "button", name: "Go" } },
    });

    await store.getState().discardFor("ws", "wf");

    expect(client.browser.discardRecording).toHaveBeenCalledWith({ workspaceId: "ws", workflowId: "wf" });
    expect(store.getState()).toMatchObject({
      phase: "idle",
      stopping: false,
      operation: "record",
      workspaceId: null,
      workflowId: null,
      nodeId: null,
      recordingId: null,
      anchorId: null,
      frameId: null,
      frameLabel: "Recording",
      rerecordScope: null,
      steps: [],
      placedSteps: [],
      picked: null,
      lastSeq: 0,
      appliedSeq: 0,
      placedSeq: 0,
      ackedSeq: 0,
      acknowledgedStepIds: [],
      resyncPending: false,
      stepSeqById: {},
    });
    vi.mocked(sonner.toast.success).mockClear();
    emit({ kind: "step", recordingId: "recording-1", workflowId: "wf", seq: 2, step: recorded });
    emit({ kind: "ended", recordingId: "recording-1", workflowId: "wf", lastSeq: 0 });
    expect(store.getState().steps).toEqual([]);
    expect(store.getState().lastSeq).toBe(0);
    expect(sonner.toast.success).not.toHaveBeenCalled();
  });

  it("awaits bridge even with no local recording id and never clears a newer unrelated operation", async () => {
    const { client, store } = await subscribedStore();
    let resolveDiscard: () => void = () => undefined;
    vi.mocked(client.browser.discardRecording).mockReturnValue(
      new Promise<void>((resolve) => (resolveDiscard = resolve)),
    );
    store.setState({ phase: "idle", operation: "record", workspaceId: null, workflowId: null, nodeId: null, recordingId: null, anchorId: null, frameId: null, frameLabel: "Recording", rerecordScope: null, steps: [], placedSteps: [], picked: null, lastSeq: 0, appliedSeq: 0, placedSeq: 0, ackedSeq: 0, acknowledgedStepIds: [], resyncPending: false, stepSeqById: {} });

    let settled = false;
    const discarding = store.getState().discardFor("ws", "wf").then(() => {
      settled = true;
    });
    expect(client.browser.discardRecording).toHaveBeenCalledWith({ workspaceId: "ws", workflowId: "wf" });
    await flush();
    expect(settled).toBe(false);

    store.setState(recordingState("ws2", "wf2", "recording-2"));
    resolveDiscard();
    await discarding;
    expect(store.getState()).toMatchObject({
      phase: "recording",
      workspaceId: "ws2",
      workflowId: "wf2",
      recordingId: "recording-2",
      steps: [recorded],
    });
  });

  it("leaves another workflow or another workspace's slot unchanged", async () => {
    const { client, store } = await subscribedStore();
    vi.mocked(client.browser.discardRecording).mockResolvedValue(undefined);

    store.setState(recordingState("ws", "other"));
    await store.getState().discardFor("ws", "wf");
    expect(store.getState()).toMatchObject({ phase: "recording", workspaceId: "ws", workflowId: "other", steps: [recorded] });

    store.setState(recordingState("other-ws", "wf"));
    await store.getState().discardFor("ws", "wf");
    expect(store.getState()).toMatchObject({ phase: "recording", workspaceId: "other-ws", workflowId: "wf", steps: [recorded] });
  });

  it("ignores a stale resume that arrives for the discarded recording", async () => {
    const { client, store, emit } = await subscribedStore();
    vi.mocked(client.browser.discardRecording).mockResolvedValue(undefined);
    let resolveResume: (value: BrowserRecordingResume | null) => void = () => undefined;
    vi.mocked(client.browser.recordingStatus).mockReturnValueOnce(
      new Promise((resolve) => (resolveResume = resolve)),
    );
    store.setState(recordingState("ws", "wf"));
    emit({ kind: "ended", recordingId: "recording-1", workflowId: "wf", lastSeq: 2 });
    await vi.waitFor(() => expect(client.browser.recordingStatus).toHaveBeenCalled());

    await store.getState().discardFor("ws", "wf");
    resolveResume({
      status,
      active: false,
      lastSeq: 2,
      acknowledgedStepIds: [],
      steps: [{ seq: 2, step: recorded }],
    });
    await flush();

    expect(store.getState()).toMatchObject({
      phase: "idle",
      workflowId: null,
      recordingId: null,
      steps: [],
      lastSeq: 0,
      ackedSeq: 0,
      resyncPending: false,
    });
  });
});

describe("BrowserRecordingStore M2.4 startup, placement and membership", () => {
  const flush = async (turns = 16): Promise<void> => {
    for (let i = 0; i < turns; i++) await Promise.resolve();
  };
  const scope: BrowserRerecordScope = {
    predecessorId: "open",
    replacedIds: ["delete"],
    successorId: null,
    frameId: null,
    digest: "a".repeat(64),
  };
  const recordStatus: BrowserRecordingStatus = {
    recordingId: "recording-1",
    workspaceId: "ws",
    workflowId: "wf",
    operation: "record",
    anchorId: "selected-anchor",
  };
  const rerecordStatus: BrowserRecordingStatus = {
    recordingId: "recording-2",
    workspaceId: "ws",
    workflowId: "wf",
    operation: "rerecord",
    nodeId: "delete",
    rerecordScope: scope,
  };
  const recordAfterStatus: BrowserRecordingStatus = {
    recordingId: "recording-3",
    workspaceId: "ws",
    workflowId: "wf",
    operation: "record-after",
    nodeId: "after-node",
  };
  const started = (status: BrowserRecordingStatus): BrowserRecordingEvent => ({
    kind: "started",
    status,
    recordingId: status.recordingId,
    workflowId: status.workflowId,
  });
  const stepEvent = (
    stepId: string,
    seq: number,
    config: RecordedBrowserStep["config"],
    recordingId = "recording-1",
    workflowId = "wf",
  ): BrowserRecordingEvent => ({
    kind: "step",
    recordingId,
    workflowId,
    seq,
    step: { stepId, config },
  });
  const navigate = (url: string): RecordedBrowserStep["config"] => ({ action: "navigate", url });
  const fill = (value: string): RecordedBrowserStep["config"] => ({
    action: "fill",
    locator: { kind: "role", role: "textbox", name: "Name" },
    value,
  });
  const ended = (recordingId: string, lastSeq: number, workflowId = "wf"): BrowserRecordingEvent => ({
    kind: "ended",
    recordingId,
    workflowId,
    lastSeq,
  });
  const replayRequest = { workspaceId: "ws", workflowId: "wf", environmentId: null, nodeId: "delete" };
  const recordRequest = {
    workspaceId: "ws",
    workflowId: "wf",
    environmentId: null,
    anchorId: "selected-anchor",
    startUrl: "https://dev.test/",
  };

  async function harness() {
    vi.resetModules();
    const client = await import("../utils/apiweaveClient");
    const storeModule = await import("./BrowserRecordingStore");
    const sonner = await import("sonner");
    vi.resetAllMocks();
    let emit: (event: BrowserRecordingEvent) => void = () => undefined;
    vi.mocked(client.browser.onRecording).mockImplementation((callback) => {
      emit = callback;
      return () => undefined;
    });
    vi.mocked(client.browser.recordingStatus).mockResolvedValue(null);
    vi.mocked(client.browser.startRecording).mockResolvedValue(recordStatus);
    vi.mocked(client.browser.stopRecording).mockResolvedValue(undefined);
    vi.mocked(client.browser.ackRecording).mockResolvedValue(undefined);
    vi.mocked(client.browser.discardRecording).mockResolvedValue(undefined);
    vi.mocked(client.browser.repickElement).mockResolvedValue(undefined);
    vi.mocked(client.browser.rerecordFrom).mockResolvedValue(null);
    vi.mocked(client.browser.recordAfter).mockResolvedValue(null);
    return {
      client,
      storeModule,
      store: storeModule.useBrowserRecordingStore,
      sonner,
      emit: (event: BrowserRecordingEvent) => emit(event),
    };
  }

  it("S1: a fresh renderer that saw null activates on started, keeps steps and can Stop", async () => {
    const { client, storeModule, store, emit } = await harness();
    storeModule.subscribeToRecording();
    await flush();
    expect(store.getState().phase).toBe("idle");

    emit(started(recordStatus));
    expect(store.getState()).toMatchObject({
      phase: "recording",
      operation: "record",
      workspaceId: "ws",
      workflowId: "wf",
      recordingId: "recording-1",
      anchorId: "selected-anchor",
      frameId: null,
      frameLabel: "Recording",
      rerecordScope: null,
      stopping: false,
    });
    emit(stepEvent("a", 1, navigate("https://dev.test/")));
    emit(stepEvent("b", 2, fill("hello")));
    expect(store.getState().steps.map((entry) => entry.stepId)).toEqual(["a", "b"]);

    await store.getState().stop();
    expect(client.browser.stopRecording).toHaveBeenCalledOnce();
    expect(store.getState().stopping).toBe(true);
    emit(ended("recording-1", 2));
    expect(store.getState()).toMatchObject({ phase: "idle", stopping: false, recordingId: "recording-1" });
  });

  it("S1/S3: started, step and ended held before the initial snapshot apply in order", async () => {
    const { client, storeModule, store, sonner, emit } = await harness();
    let resolveResume: (value: BrowserRecordingResume | null) => void = () => undefined;
    vi.mocked(client.browser.recordingStatus).mockReturnValueOnce(
      new Promise((resolve) => (resolveResume = resolve)),
    );
    storeModule.subscribeToRecording();
    await flush();
    expect(client.browser.recordingStatus).toHaveBeenCalledTimes(1);

    emit(started(recordStatus));
    emit(stepEvent("a", 1, navigate("https://dev.test/")));
    emit(ended("recording-1", 1));
    expect(store.getState().phase).toBe("idle");

    resolveResume(null);
    await flush();
    expect(store.getState()).toMatchObject({
      phase: "idle",
      operation: "record",
      workflowId: "wf",
      recordingId: "recording-1",
      anchorId: "selected-anchor",
      frameId: null,
      stopping: false,
      lastSeq: 1,
      appliedSeq: 1,
    });
    expect(store.getState().steps.map((entry) => entry.stepId)).toEqual(["a"]);
    expect(sonner.toast.success).toHaveBeenCalledWith("Recorded 1 step");
  });

  it("S2/S3: started then ended with zero steps before the initial snapshot stays terminal with metadata", async () => {
    const { client, storeModule, store, sonner, emit } = await harness();
    let resolveResume: (value: BrowserRecordingResume | null) => void = () => undefined;
    vi.mocked(client.browser.recordingStatus).mockReturnValueOnce(
      new Promise((resolve) => (resolveResume = resolve)),
    );
    storeModule.subscribeToRecording();
    await flush();

    emit(started(recordStatus));
    emit(ended("recording-1", 0));
    resolveResume(null);
    await flush();

    expect(store.getState()).toMatchObject({
      phase: "idle",
      operation: "record",
      workspaceId: "ws",
      workflowId: "wf",
      recordingId: "recording-1",
      anchorId: "selected-anchor",
      frameId: null,
      stopping: false,
      steps: [],
      lastSeq: 0,
      appliedSeq: 0,
    });
    expect(sonner.toast.success).toHaveBeenCalledWith("Recorded 0 steps");
  });

  it("S2: keeps navigate then the fill's latest config in first-arrival order after a stale null", async () => {
    const { storeModule, store, emit } = await harness();
    storeModule.subscribeToRecording();
    await flush();

    emit(started(recordStatus));
    emit(stepEvent("nav", 1, navigate("https://dev.test/")));
    emit(stepEvent("fill", 2, fill("a")));
    emit(stepEvent("fill", 3, fill("ab")));

    expect(store.getState().steps.map((entry) => [entry.stepId, entry.config])).toEqual([
      ["nav", navigate("https://dev.test/")],
      ["fill", fill("ab")],
    ]);
    expect(store.getState()).toMatchObject({ lastSeq: 3, appliedSeq: 3, stepSeqById: { nav: 1, fill: 3 } });
  });

  it("S3: started before the IPC reply preserves local frameLabel, anchor and stopping; the reply does not reset", async () => {
    const { client, store, emit } = await harness();
    let resolveStart: (value: BrowserRecordingStatus) => void = () => undefined;
    vi.mocked(client.browser.startRecording).mockReturnValueOnce(
      new Promise((resolve) => (resolveStart = resolve)),
    );
    const starting = store.getState().start(recordRequest, "My recording");
    await flush();
    expect(client.browser.startRecording).toHaveBeenCalledTimes(1);

    const stopping = store.getState().stop();
    expect(store.getState()).toMatchObject({ phase: "starting", stopping: true });
    emit(started(recordStatus));
    expect(store.getState()).toMatchObject({
      phase: "recording",
      stopping: true,
      frameLabel: "My recording",
      anchorId: "selected-anchor",
      recordingId: "recording-1",
    });
    emit(stepEvent("a", 1, navigate("https://dev.test/")));
    resolveStart(recordStatus);
    await starting;
    await stopping;
    expect(store.getState()).toMatchObject({
      phase: "recording",
      stopping: true,
      frameLabel: "My recording",
      anchorId: "selected-anchor",
      recordingId: "recording-1",
    });
    expect(store.getState().steps.map((entry) => entry.stepId)).toEqual(["a"]);
    emit(ended("recording-1", 1));
    expect(store.getState()).toMatchObject({ phase: "idle", stopping: false });
  });

  it("S3: started then ended before the IPC reply never resurrects when startRecording resolves", async () => {
    const { client, store, sonner, emit } = await harness();
    let resolveStart: (value: BrowserRecordingStatus) => void = () => undefined;
    vi.mocked(client.browser.startRecording).mockReturnValueOnce(
      new Promise((resolve) => (resolveStart = resolve)),
    );
    const starting = store.getState().start(recordRequest, "My recording");
    await flush();

    emit(started(recordStatus));
    emit(ended("recording-1", 0));
    expect(store.getState().phase).toBe("idle");
    resolveStart(recordStatus);
    await starting;

    expect(store.getState()).toMatchObject({ phase: "idle", recordingId: "recording-1", steps: [] });
    expect(sonner.toast.error).not.toHaveBeenCalled();
  });

  it("S4: duplicate started for the same active ID never resets steps, derived placement or stopping", async () => {
    const { client, store, emit } = await harness();
    vi.mocked(client.browser.rerecordFrom).mockResolvedValueOnce(rerecordStatus);
    await store.getState().rerecord({ ...replayRequest, rerecordScope: scope }, "Re-recorded");
    emit(started(rerecordStatus));
    emit(stepEvent("b", 1, navigate("https://dev.test/b"), "recording-2"));
    const before = store.getState().steps;
    store.getState().setAnchor("derived-anchor", "frame-1");
    const stopping = store.getState().stop();
    expect(store.getState()).toMatchObject({ stopping: true, anchorId: "derived-anchor", frameId: "frame-1" });

    emit(started(rerecordStatus));
    await stopping;
    expect(store.getState()).toMatchObject({
      phase: "recording",
      stopping: true,
      operation: "rerecord",
      nodeId: "delete",
      frameLabel: "Re-recorded",
      recordingId: "recording-2",
      anchorId: "derived-anchor",
      frameId: "frame-1",
      rerecordScope: scope,
    });
    expect(store.getState().steps).toBe(before);
  });

  it("S4: duplicate started for the same terminal ID never resurrects or resets its steps", async () => {
    const { storeModule, store, emit } = await harness();
    storeModule.subscribeToRecording();
    await flush();
    emit(started(recordStatus));
    emit(stepEvent("a", 1, navigate("https://dev.test/")));
    emit(ended("recording-1", 1));
    const before = store.getState().steps;

    emit(started(recordStatus));
    expect(store.getState()).toMatchObject({
      phase: "idle",
      recordingId: "recording-1",
      lastSeq: 1,
      appliedSeq: 1,
      anchorId: "selected-anchor",
    });
    expect(store.getState().steps).toBe(before);
  });

  it("S4: a stale active resume for a terminal recording stays idle while filling its missing steps", async () => {
    const { client, store, emit } = await harness();
    await store.getState().start(recordRequest, "My recording");
    emit(started(recordStatus));
    emit(stepEvent("a", 1, navigate("https://dev.test/a")));
    emit(ended("recording-1", 1));

    let resolveResume: (value: BrowserRecordingResume | null) => void = () => undefined;
    vi.mocked(client.browser.recordingStatus).mockReturnValueOnce(
      new Promise((resolve) => (resolveResume = resolve)),
    );
    emit(stepEvent("d", 4, navigate("https://dev.test/d")));
    await flush();
    resolveResume({
      status: recordStatus,
      active: true,
      lastSeq: 4,
      acknowledgedStepIds: [],
      steps: [
        { seq: 2, step: { stepId: "b", config: navigate("https://dev.test/b") } },
        { seq: 3, step: { stepId: "c", config: navigate("https://dev.test/c") } },
        { seq: 4, step: { stepId: "d", config: navigate("https://dev.test/d") } },
      ],
    });
    await flush();

    expect(store.getState()).toMatchObject({
      phase: "idle",
      stopping: false,
      recordingId: "recording-1",
      anchorId: "selected-anchor",
      lastSeq: 4,
      appliedSeq: 4,
    });
    expect(store.getState().steps.map((entry) => entry.stepId)).toEqual(["a", "b", "c", "d"]);
  });

  it("S4: an inactive resume before buffered activation never resurrects the terminal recording", async () => {
    const { client, storeModule, store, emit } = await harness();
    let resolveResume: (value: BrowserRecordingResume | null) => void = () => undefined;
    vi.mocked(client.browser.recordingStatus).mockReturnValueOnce(
      new Promise((resolve) => (resolveResume = resolve)),
    );
    storeModule.subscribeToRecording();
    await flush();

    emit(started(recordStatus));
    resolveResume({
      status: recordStatus,
      active: false,
      lastSeq: 1,
      acknowledgedStepIds: ["a"],
      steps: [{ seq: 1, step: { stepId: "a", config: navigate("https://dev.test/") } }],
    });
    await flush();

    expect(store.getState()).toMatchObject({
      phase: "idle",
      recordingId: "recording-1",
      workflowId: "wf",
      anchorId: "selected-anchor",
      acknowledgedStepIds: ["a"],
      lastSeq: 1,
      appliedSeq: 1,
    });
    expect(store.getState().steps.map((entry) => entry.stepId)).toEqual(["a"]);
  });

  it("S4: an active resume and buffered duplicate started keep merged steps and membership", async () => {
    const { client, storeModule, store, emit } = await harness();
    let resolveResume: (value: BrowserRecordingResume | null) => void = () => undefined;
    vi.mocked(client.browser.recordingStatus).mockReturnValueOnce(
      new Promise((resolve) => (resolveResume = resolve)),
    );
    storeModule.subscribeToRecording();
    await flush();

    emit(started(recordStatus));
    resolveResume({
      status: recordStatus,
      active: true,
      lastSeq: 2,
      acknowledgedStepIds: ["a"],
      steps: [{ seq: 2, step: { stepId: "b", config: navigate("https://dev.test/b") } }],
    });
    await flush();

    expect(store.getState()).toMatchObject({
      phase: "recording",
      recordingId: "recording-1",
      anchorId: "selected-anchor",
      acknowledgedStepIds: ["a"],
      lastSeq: 2,
      appliedSeq: 2,
    });
    expect(store.getState().steps.map((entry) => entry.stepId)).toEqual(["b"]);
  });

  it("S4: an event arriving after the resync drain at completion is applied, not stranded", async () => {
    const { client, storeModule, store, emit } = await harness();
    storeModule.subscribeToRecording();
    await flush();
    emit(started(recordStatus));
    emit(stepEvent("a", 1, navigate("https://dev.test/a")));

    let resolveResume: (value: BrowserRecordingResume | null) => void = () => undefined;
    vi.mocked(client.browser.recordingStatus).mockReturnValueOnce(
      new Promise((resolve) => (resolveResume = resolve)),
    );
    emit(stepEvent("c", 3, navigate("https://dev.test/c")));
    await flush();
    expect(client.browser.recordingStatus).toHaveBeenCalled();

    resolveResume({
      status: recordStatus,
      active: true,
      lastSeq: 3,
      acknowledgedStepIds: [],
      steps: [
        { seq: 2, step: { stepId: "b", config: navigate("https://dev.test/b") } },
        { seq: 3, step: { stepId: "c", config: navigate("https://dev.test/c") } },
      ],
    });
    await Promise.resolve();
    emit(stepEvent("d", 4, navigate("https://dev.test/d")));
    await flush();

    expect(store.getState().steps.map((entry) => entry.stepId)).toEqual(["a", "b", "c", "d"]);
    expect(store.getState()).toMatchObject({ appliedSeq: 4, lastSeq: 4, resyncPending: false });
    expect(client.browser.recordingStatus).toHaveBeenCalledTimes(2);
  });

  it("S5: a failed start leaves no claimed slot and a later start works", async () => {
    const { client, store, sonner } = await harness();
    vi.mocked(client.browser.startRecording).mockRejectedValueOnce(new Error("browser missing"));
    await store.getState().start(recordRequest, "My recording");

    expect(store.getState()).toMatchObject({
      phase: "idle",
      workflowId: null,
      recordingId: null,
      steps: [],
      stopping: false,
    });
    expect(sonner.toast.error).toHaveBeenCalledWith("browser missing");

    await store.getState().start(recordRequest, "My recording");
    expect(client.browser.startRecording).toHaveBeenCalledTimes(2);
    expect(store.getState()).toMatchObject({ phase: "recording", recordingId: "recording-1" });
  });

  it("S5: discard before start success suppresses the stale reply and activation", async () => {
    const { client, store, sonner, emit } = await harness();
    let resolveStart: (value: BrowserRecordingStatus) => void = () => undefined;
    vi.mocked(client.browser.startRecording).mockReturnValueOnce(
      new Promise((resolve) => (resolveStart = resolve)),
    );
    const starting = store.getState().start(recordRequest, "My recording");
    await flush();
    expect(store.getState().phase).toBe("starting");

    await store.getState().discardFor("ws", "wf");
    expect(store.getState()).toMatchObject({ phase: "idle", workflowId: null, recordingId: null });
    emit(started(recordStatus));
    resolveStart(recordStatus);
    await starting;

    expect(store.getState()).toMatchObject({
      phase: "idle",
      workflowId: null,
      recordingId: null,
      steps: [],
      stopping: false,
    });
    expect(sonner.toast.error).not.toHaveBeenCalled();
  });

  it("S5: discard before a failed start suppresses the stale rejection toast", async () => {
    const { client, store, sonner } = await harness();
    let rejectStart: (error: Error) => void = () => undefined;
    vi.mocked(client.browser.startRecording).mockReturnValueOnce(
      new Promise((_resolve, reject) => (rejectStart = reject)),
    );
    const starting = store.getState().start(recordRequest, "My recording");
    await flush();
    await store.getState().discardFor("ws", "wf");
    rejectStart(new Error("late failure"));
    await starting;

    expect(store.getState().phase).toBe("idle");
    expect(sonner.toast.error).not.toHaveBeenCalled();
  });

  it("S5: an unknown-ID discard tombstone during reload blocks stale resume and activation", async () => {
    const { client, storeModule, store, emit } = await harness();
    let resolveResume: (value: BrowserRecordingResume | null) => void = () => undefined;
    vi.mocked(client.browser.recordingStatus).mockReturnValueOnce(
      new Promise((resolve) => (resolveResume = resolve)),
    );
    storeModule.subscribeToRecording();
    await flush();

    await store.getState().discardFor("ws", "wf");
    resolveResume({
      status: recordStatus,
      active: true,
      lastSeq: 0,
      acknowledgedStepIds: [],
      steps: [],
    });
    await flush();
    emit(started(recordStatus));
    expect(store.getState()).toMatchObject({
      phase: "idle",
      workflowId: null,
      recordingId: null,
      steps: [],
    });

    vi.mocked(client.browser.startRecording).mockResolvedValueOnce({
      recordingId: "recording-9",
      workspaceId: "ws",
      workflowId: "wf",
      operation: "record",
      anchorId: "selected-anchor",
    });
    await store.getState().start(recordRequest, "New recording");
    const freshStatus: BrowserRecordingStatus = {
      recordingId: "recording-9",
      workspaceId: "ws",
      workflowId: "wf",
      operation: "record",
      anchorId: "selected-anchor",
    };
    emit(started(freshStatus));
    expect(store.getState()).toMatchObject({ phase: "recording", recordingId: "recording-9" });
  });

  it("S5: a known-ID discard tombstone also blocks a later activation for that recording", async () => {
    const { storeModule, store, emit } = await harness();
    storeModule.subscribeToRecording();
    await flush();
    emit(started(recordStatus));
    emit(stepEvent("a", 1, navigate("https://dev.test/")));
    await store.getState().discardFor("ws", "wf");

    emit(started(recordStatus));
    emit(ended("recording-1", 1));
    expect(store.getState()).toMatchObject({ phase: "idle", workflowId: null, recordingId: null, steps: [] });
  });

  it("S6: reload during re-record replay/attach restores exact metadata, scope and membership", async () => {
    const { client, storeModule, store } = await harness();
    vi.mocked(client.browser.recordingStatus).mockResolvedValueOnce({
      status: rerecordStatus,
      active: true,
      lastSeq: 3,
      acknowledgedStepIds: ["a"],
      steps: [
        { seq: 2, step: { stepId: "b", config: navigate("https://dev.test/b") } },
        { seq: 3, step: { stepId: "c", config: navigate("https://dev.test/c") } },
      ],
    });
    storeModule.subscribeToRecording();
    await flush();

    expect(store.getState()).toMatchObject({
      phase: "recording",
      operation: "rerecord",
      workspaceId: "ws",
      workflowId: "wf",
      nodeId: "delete",
      recordingId: "recording-2",
      anchorId: null,
      frameId: null,
      frameLabel: "Recording",
      rerecordScope: scope,
      acknowledgedStepIds: ["a"],
      lastSeq: 3,
      appliedSeq: 3,
      resyncPending: false,
    });
    expect(store.getState().steps.map((entry) => entry.stepId)).toEqual(["b", "c"]);
  });

  it("S6: a fresh renderer attaches to started for re-record and record-after with exact placement", async () => {
    const { storeModule, store, emit } = await harness();
    storeModule.subscribeToRecording();
    await flush();

    emit(started(rerecordStatus));
    expect(store.getState()).toMatchObject({
      phase: "recording",
      operation: "rerecord",
      nodeId: "delete",
      recordingId: "recording-2",
      anchorId: null,
      frameId: null,
      rerecordScope: scope,
    });

    // A new recording replaces the settled terminal slot.
    emit(ended("recording-2", 0));
    emit(started(recordAfterStatus));
    expect(store.getState()).toMatchObject({
      phase: "recording",
      operation: "record-after",
      nodeId: "after-node",
      recordingId: "recording-3",
      anchorId: "after-node",
      frameId: null,
      rerecordScope: null,
    });
  });

  it("S6: competing claims serialize and a second claim cannot overwrite the first", async () => {
    const { client, store } = await harness();
    let resolveStart: (value: BrowserRecordingStatus) => void = () => undefined;
    vi.mocked(client.browser.startRecording).mockReturnValueOnce(
      new Promise((resolve) => (resolveStart = resolve)),
    );
    const first = store.getState().start(recordRequest, "First");
    await flush();
    expect(store.getState()).toMatchObject({ phase: "starting", frameLabel: "First", anchorId: "selected-anchor" });

    await store.getState().rerecord({ ...replayRequest, rerecordScope: scope }, "Second");
    expect(client.browser.rerecordFrom).not.toHaveBeenCalled();
    expect(store.getState()).toMatchObject({
      phase: "starting",
      operation: "record",
      workflowId: "wf",
      anchorId: "selected-anchor",
      frameLabel: "First",
    });

    resolveStart(recordStatus);
    await first;
    expect(store.getState()).toMatchObject({ phase: "recording", recordingId: "recording-1" });
  });

  it("S6: a stale claim status check after discard cannot start a recording or toast", async () => {
    const { client, store, sonner, emit } = await harness();
    await store.getState().start(recordRequest, "Old");
    emit(started(recordStatus));
    emit(stepEvent("a", 1, navigate("https://dev.test/")));
    emit(ended("recording-1", 1));

    let resolveResume: (value: BrowserRecordingResume | null) => void = () => undefined;
    vi.mocked(client.browser.recordingStatus).mockReturnValueOnce(
      new Promise((resolve) => (resolveResume = resolve)),
    );
    vi.mocked(client.browser.startRecording).mockClear();
    const staleClaim = store.getState().start(recordRequest, "New");
    await flush();
    await store.getState().discardFor("ws", "wf");
    resolveResume(null);
    await staleClaim;

    expect(client.browser.startRecording).not.toHaveBeenCalled();
    expect(sonner.toast.error).not.toHaveBeenCalled();
    expect(store.getState()).toMatchObject({ phase: "idle", workflowId: null, recordingId: null });
  });

  it("S6: a stale Stop rejection after ended does not clear a newer state or toast", async () => {
    const { client, store, sonner, emit } = await harness();
    let rejectStop: (error: Error) => void = () => undefined;
    vi.mocked(client.browser.stopRecording).mockReturnValueOnce(
      new Promise((_resolve, reject) => (rejectStop = reject)),
    );
    await store.getState().start(recordRequest, "My recording");
    const stopping = store.getState().stop();
    expect(store.getState().stopping).toBe(true);
    emit(ended("recording-1", 0));
    expect(store.getState()).toMatchObject({ phase: "idle", stopping: false });
    rejectStop(new Error("late stop failure"));
    await stopping;

    expect(store.getState()).toMatchObject({ phase: "idle", stopping: false });
    expect(sonner.toast.error).not.toHaveBeenCalled();
  });

  it("ordinary start uses only the request anchor, and resetPlacement keeps it", async () => {
    const { client, store, emit } = await harness();
    const chosenStatus: BrowserRecordingStatus = { ...recordStatus, anchorId: "chosen-node" };
    const statusWithoutAnchor: BrowserRecordingStatus = {
      recordingId: chosenStatus.recordingId,
      workspaceId: chosenStatus.workspaceId,
      workflowId: chosenStatus.workflowId,
      operation: chosenStatus.operation,
    };
    vi.mocked(client.browser.startRecording).mockResolvedValueOnce(statusWithoutAnchor);
    await store.getState().start({ ...recordRequest, anchorId: "chosen-node" }, "Ordinary");
    expect(client.browser.startRecording).toHaveBeenCalledWith({ ...recordRequest, anchorId: "chosen-node" });
    emit(started(chosenStatus));
    emit(stepEvent("a", 1, navigate("https://dev.test/")));
    expect(store.getState()).toMatchObject({ anchorId: "chosen-node", frameId: null });

    store.getState().resetPlacement();
    expect(store.getState()).toMatchObject({ anchorId: "chosen-node", frameId: null });
  });

  it("ordinary resume restores the exact status anchor and never infers one when absent", async () => {
    const first = await harness();
    vi.mocked(first.client.browser.recordingStatus).mockResolvedValueOnce({
      status: { ...recordStatus, anchorId: "exact-anchor" },
      active: true,
      lastSeq: 0,
      acknowledgedStepIds: [],
      steps: [],
    });
    first.storeModule.subscribeToRecording();
    await flush();
    expect(first.store.getState()).toMatchObject({ anchorId: "exact-anchor", frameId: null });

    const second = await harness();
    const withoutAnchor: BrowserRecordingStatus = {
      recordingId: recordStatus.recordingId,
      workspaceId: recordStatus.workspaceId,
      workflowId: recordStatus.workflowId,
      operation: recordStatus.operation,
    };
    vi.mocked(second.client.browser.recordingStatus).mockResolvedValueOnce({
      status: withoutAnchor,
      active: true,
      lastSeq: 0,
      acknowledgedStepIds: [],
      steps: [],
    });
    second.storeModule.subscribeToRecording();
    await flush();
    expect(second.store.getState()).toMatchObject({ anchorId: null, frameId: null });
  });

  it("setPlaced stops placedSeq before the first missing earlier placed step", async () => {
    const { store, emit } = await harness();
    await store.getState().start(recordRequest, "Recording");
    emit(started(recordStatus));
    emit(stepEvent("a", 1, navigate("https://dev.test/a")));
    emit(stepEvent("b", 2, navigate("https://dev.test/b")));
    const first = store.getState().steps[0];
    const second = store.getState().steps[1];
    if (first === undefined || second === undefined) throw new Error("missing test steps");

    store.getState().setPlaced([second]);
    expect(store.getState()).toMatchObject({ placedSteps: [second], placedSeq: 0 });
    store.getState().setPlaced([first]);
    expect(store.getState()).toMatchObject({ placedSteps: [first], placedSeq: 1 });
    store.getState().setPlaced([first, second]);
    expect(store.getState()).toMatchObject({ placedSteps: [first, second], placedSeq: 2 });
  });

  it("record-after launch and reset keep the nodeId as the anchor", async () => {
    const { client, store, emit } = await harness();
    vi.mocked(client.browser.recordAfter).mockResolvedValueOnce(recordAfterStatus);
    await store.getState().recordAfter({ ...replayRequest, nodeId: "after-node" }, "Recording today");
    emit(started(recordAfterStatus));
    expect(store.getState()).toMatchObject({
      operation: "record-after",
      nodeId: "after-node",
      anchorId: "after-node",
      frameId: null,
    });
    store.getState().resetPlacement();
    expect(store.getState()).toMatchObject({ anchorId: "after-node", frameId: null });
  });

  it("re-record launch carries immutable scope and initially null derived anchor/frame; reset invalidates derived placement only", async () => {
    const { client, store, emit } = await harness();
    vi.mocked(client.browser.rerecordFrom).mockResolvedValueOnce(rerecordStatus);
    await store.getState().rerecord({ ...replayRequest, rerecordScope: scope }, "Re-recorded");
    expect(client.browser.rerecordFrom).toHaveBeenCalledWith({ ...replayRequest, rerecordScope: scope });
    expect(store.getState()).toMatchObject({
      phase: "recording",
      operation: "rerecord",
      nodeId: "delete",
      anchorId: null,
      frameId: null,
      frameLabel: "Re-recorded",
      rerecordScope: scope,
    });

    emit(stepEvent("b", 1, navigate("https://dev.test/b"), "recording-2"));
    emit(stepEvent("c", 2, navigate("https://dev.test/c"), "recording-2"));
    const placedFirst = store.getState().steps[0];
    expect(placedFirst).toBeDefined();
    if (placedFirst === undefined) return;
    store.getState().setPlaced([placedFirst]);
    store.getState().setAcked(1);
    const placedSecond = store.getState().steps[1];
    expect(placedSecond).toBeDefined();
    if (placedSecond === undefined) return;
    store.getState().setPlaced([placedFirst, placedSecond]);
    store.getState().setAnchor("derived-anchor", "frame-1");

    store.getState().resetPlacement();
    expect(store.getState()).toMatchObject({
      anchorId: null,
      frameId: null,
      rerecordScope: scope,
      nodeId: "delete",
      frameLabel: "Re-recorded",
      placedSteps: [placedFirst],
      placedSeq: 1,
    });
  });

  it("same-ID resync preserves derived anchor/frame, stopping, frameLabel, scope and unchanged step identities", async () => {
    const { client, store, emit } = await harness();
    vi.mocked(client.browser.rerecordFrom).mockResolvedValueOnce(rerecordStatus);
    await store.getState().rerecord({ ...replayRequest, rerecordScope: scope }, "Re-recorded");
    emit(started(rerecordStatus));
    emit(stepEvent("b", 1, navigate("https://dev.test/b"), "recording-2"));
    const originalB = store.getState().steps[0];
    expect(originalB).toBeDefined();
    if (originalB === undefined) return;
    store.getState().setPlaced([originalB]);
    store.getState().setAnchor("derived-anchor", "frame-1");
    const stopping = store.getState().stop();

    let resolveResume: (value: BrowserRecordingResume | null) => void = () => undefined;
    vi.mocked(client.browser.recordingStatus).mockReturnValueOnce(
      new Promise((resolve) => (resolveResume = resolve)),
    );
    emit(stepEvent("d", 4, navigate("https://dev.test/d"), "recording-2"));
    await flush();
    resolveResume({
      status: rerecordStatus,
      active: true,
      lastSeq: 4,
      acknowledgedStepIds: ["b"],
      steps: [
        { seq: 1, step: { stepId: "b", config: navigate("https://dev.test/b") } },
        { seq: 2, step: { stepId: "c", config: navigate("https://dev.test/c") } },
        { seq: 3, step: { stepId: "d", config: navigate("https://dev.test/d") } },
        { seq: 4, step: { stepId: "d", config: navigate("https://dev.test/d2") } },
      ],
    });
    await flush();
    await stopping;

    expect(store.getState()).toMatchObject({
      phase: "recording",
      stopping: true,
      operation: "rerecord",
      frameLabel: "Re-recorded",
      anchorId: "derived-anchor",
      frameId: "frame-1",
      rerecordScope: scope,
      acknowledgedStepIds: ["b"],
      lastSeq: 4,
      appliedSeq: 4,
    });
    expect(store.getState().steps[0]).toBe(originalB);
    expect(store.getState().placedSteps).toEqual([originalB]);
    expect(store.getState().steps.map((entry) => entry.stepId)).toEqual(["b", "c", "d"]);
    expect(store.getState().steps[2]?.config).toEqual(navigate("https://dev.test/d2"));
  });

  it("setAcked extends acknowledgedStepIds in first-arrival order even when a step's latest seq is newer", async () => {
    const { store, emit } = await harness();
    await store.getState().start(recordRequest, "My recording");
    emit(started(recordStatus));
    emit(stepEvent("a", 1, navigate("https://dev.test/a")));
    emit(stepEvent("b", 2, navigate("https://dev.test/b")));
    emit(stepEvent("a", 3, navigate("https://dev.test/a2")));
    expect(store.getState().steps.map((entry) => entry.stepId)).toEqual(["a", "b"]);

    store.getState().setAcked(2);
    expect(store.getState()).toMatchObject({ ackedSeq: 2, acknowledgedStepIds: ["a", "b"] });
    store.getState().setAcked(3);
    expect(store.getState()).toMatchObject({ ackedSeq: 3, acknowledgedStepIds: ["a", "b"] });
  });

  it("same-ID resume preserves local acknowledged membership and unchanged placed identities", async () => {
    const { client, store, emit } = await harness();
    await store.getState().start(recordRequest, "My recording");
    emit(started(recordStatus));
    emit(stepEvent("a", 1, navigate("https://dev.test/a")));
    emit(stepEvent("b", 2, navigate("https://dev.test/b")));
    const originalA = store.getState().steps[0];
    const originalB = store.getState().steps[1];
    expect(originalA).toBeDefined();
    expect(originalB).toBeDefined();
    if (originalA === undefined || originalB === undefined) return;
    store.getState().setPlaced([originalA, originalB]);
    store.getState().setAcked(1);
    expect(store.getState().acknowledgedStepIds).toEqual(["a"]);

    let resolveResume: (value: BrowserRecordingResume | null) => void = () => undefined;
    vi.mocked(client.browser.recordingStatus).mockReturnValueOnce(
      new Promise((resolve) => (resolveResume = resolve)),
    );
    emit(stepEvent("d", 4, navigate("https://dev.test/d")));
    await flush();
    resolveResume({
      status: recordStatus,
      active: true,
      lastSeq: 4,
      acknowledgedStepIds: ["a", "b"],
      steps: [
        { seq: 2, step: { stepId: "b", config: navigate("https://dev.test/b") } },
        { seq: 3, step: { stepId: "c", config: navigate("https://dev.test/c") } },
        { seq: 4, step: { stepId: "d", config: navigate("https://dev.test/d") } },
      ],
    });
    await flush();

    expect(store.getState()).toMatchObject({
      acknowledgedStepIds: ["a", "b"],
      anchorId: "selected-anchor",
      frameId: null,
      lastSeq: 4,
      appliedSeq: 4,
    });
    expect(store.getState().steps[0]).toBe(originalA);
    expect(store.getState().steps[1]).toBe(originalB);
    expect(store.getState().placedSteps).toEqual([originalA, originalB]);
    expect(store.getState().steps.map((entry) => entry.stepId)).toEqual(["a", "b", "c", "d"]);
  });

  it("a resume for a different recording never adopts the previous recording's steps", async () => {
    const { client, storeModule, store } = await harness();
    let resolveResume: (value: BrowserRecordingResume | null) => void = () => undefined;
    vi.mocked(client.browser.recordingStatus).mockReturnValueOnce(
      new Promise((resolve) => (resolveResume = resolve)),
    );
    storeModule.subscribeToRecording();
    await flush();
    const oldStep: RecordedBrowserStep = { stepId: "old", config: navigate("https://dev.test/old") };
    store.setState({
      phase: "idle",
      operation: "record",
      workspaceId: "ws",
      workflowId: "old-wf",
      nodeId: null,
      recordingId: "recording-old",
      anchorId: "old-anchor",
      frameId: null,
      frameLabel: "Old",
      rerecordScope: null,
      steps: [oldStep],
      placedSteps: [oldStep],
      picked: null,
      lastSeq: 1,
      appliedSeq: 1,
      placedSeq: 1,
      ackedSeq: 1,
      acknowledgedStepIds: ["old"],
      resyncPending: true,
      stepSeqById: { old: 1 },
    });
    const newStatus: BrowserRecordingStatus = {
      recordingId: "recording-new",
      workspaceId: "ws",
      workflowId: "new-wf",
      operation: "record",
      anchorId: "new-anchor",
    };
    resolveResume({
      status: newStatus,
      active: true,
      lastSeq: 1,
      acknowledgedStepIds: [],
      steps: [{ seq: 1, step: { stepId: "new", config: navigate("https://dev.test/new") } }],
    });
    await flush();

    expect(store.getState()).toMatchObject({
      phase: "recording",
      workflowId: "new-wf",
      recordingId: "recording-new",
      anchorId: "new-anchor",
      acknowledgedStepIds: [],
      placedSteps: [],
    });
    expect(store.getState().steps.map((entry) => entry.stepId)).toEqual(["new"]);
  });

  it("rejects inconsistent started ids and unrelated activation during a claimed or unacknowledged owner", async () => {
    const { client, storeModule, store, emit } = await harness();
    storeModule.subscribeToRecording();
    await flush();
    emit({
      kind: "started",
      status: recordStatus,
      recordingId: "other-recording",
      workflowId: "wf",
    });
    expect(store.getState().phase).toBe("idle");

    let resolveStart: (value: BrowserRecordingStatus) => void = () => undefined;
    vi.mocked(client.browser.startRecording).mockReturnValueOnce(
      new Promise((resolve) => (resolveStart = resolve)),
    );
    const starting = store.getState().start(recordRequest, "Claimed");
    await flush();
    emit(started({ ...recordStatus, recordingId: "other-recording", workflowId: "other-wf" }));
    expect(store.getState()).toMatchObject({ phase: "starting", workflowId: "wf" });
    emit(started(recordStatus));
    expect(store.getState()).toMatchObject({ phase: "recording", recordingId: "recording-1" });
    resolveStart(recordStatus);
    await starting;

    emit(stepEvent("a", 1, navigate("https://dev.test/a")));
    emit(ended("recording-1", 1));
    emit(started({ ...recordStatus, recordingId: "recording-2" }));
    expect(store.getState()).toMatchObject({ phase: "idle", recordingId: "recording-1" });
    expect(store.getState().steps.map((entry) => entry.stepId)).toEqual(["a"]);
    expect(client.browser.startRecording).toHaveBeenCalledOnce();
  });

  type ReplayKind = "rerecord" | "recordAfter" | "repick";
  const REPLAY_FAILURES: Record<ReplayKind, string> = {
    rerecord: "The steps before this one did not pass.",
    recordAfter: "No browser step up to this one opens a page",
    repick: "The element cannot be described safely",
  };

  async function beginReplay(kind: ReplayKind) {
    const h = await harness();
    let rejectInvoke: (error: Error) => void = () => undefined;
    const failure = new Promise<never>((_resolve, reject) => {
      rejectInvoke = reject;
    });
    let launching: Promise<void>;
    if (kind === "rerecord") {
      vi.mocked(h.client.browser.rerecordFrom).mockReturnValueOnce(failure);
      launching = h.store.getState().rerecord({ ...replayRequest, nodeId: "delete" }, "Re-recorded");
    } else if (kind === "recordAfter") {
      vi.mocked(h.client.browser.recordAfter).mockReturnValueOnce(failure);
      launching = h.store.getState().recordAfter({ ...replayRequest, nodeId: "after-node" }, "Recording today");
    } else {
      vi.mocked(h.client.browser.repickElement).mockReturnValueOnce(failure);
      launching = h.store.getState().repick({ ...replayRequest, nodeId: "delete" });
    }
    await flush();
    return { ...h, launching, rejectInvoke };
  }

  it.each(["rerecord", "recordAfter", "repick"] as const)(
    "shows the failure once when ended arrives before the %s invoke rejects",
    async (kind) => {
      const { store, sonner, emit, launching, rejectInvoke } = await beginReplay(kind);
      emit(ended("recording-2", 0));
      expect(store.getState().phase).toBe("idle");

      rejectInvoke(new Error(REPLAY_FAILURES[kind]));
      await launching;

      expect(sonner.toast.error).toHaveBeenCalledTimes(1);
      expect(sonner.toast.error).toHaveBeenCalledWith(REPLAY_FAILURES[kind]);
      expect(store.getState()).toMatchObject({ phase: "idle", stopping: false });
    },
  );

  it.each(["rerecord", "recordAfter", "repick"] as const)(
    "shows the failure once when the %s invoke rejects before ended",
    async (kind) => {
      const { store, sonner, emit, launching, rejectInvoke } = await beginReplay(kind);
      rejectInvoke(new Error(REPLAY_FAILURES[kind]));
      await launching;

      expect(sonner.toast.error).toHaveBeenCalledTimes(1);
      expect(sonner.toast.error).toHaveBeenCalledWith(REPLAY_FAILURES[kind]);
      expect(store.getState()).toMatchObject({ phase: "idle", stopping: false });

      emit(ended("recording-2", 0));
      expect(sonner.toast.error).toHaveBeenCalledTimes(1);
      expect(store.getState()).toMatchObject({ phase: "idle", stopping: false });
    },
  );

  it("a rejected Stop during starting clears its stopped mark so the later launch failure is shown once", async () => {
    const { client, store, sonner } = await harness();
    let rejectStart: (error: Error) => void = () => undefined;
    let rejectStop: (error: Error) => void = () => undefined;
    vi.mocked(client.browser.startRecording).mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectStart = reject;
      }),
    );
    vi.mocked(client.browser.stopRecording).mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectStop = reject;
      }),
    );
    const launching = store.getState().start(recordRequest, "My recording");
    await flush();
    const stopping = store.getState().stop();
    expect(store.getState()).toMatchObject({ phase: "starting", stopping: true });

    rejectStop(new Error("stop rejected during starting"));
    await stopping;
    expect(vi.mocked(sonner.toast.error).mock.calls.filter(([message]) => message === "stop rejected during starting")).toHaveLength(1);
    expect(store.getState()).toMatchObject({ phase: "starting", stopping: false });

    rejectStart(new Error("launch failed after rejected stop"));
    await launching;
    expect(vi.mocked(sonner.toast.error).mock.calls.filter(([message]) => message === "launch failed after rejected stop")).toHaveLength(1);
    expect(store.getState()).toMatchObject({ phase: "idle", stopping: false });
  });

  it.each(["rerecord", "recordAfter", "repick"] as const)(
    "a rejected Stop during %s replay clears its stopped mark so the later launch failure is shown once",
    async (kind) => {
      const { client, store, sonner, launching, rejectInvoke } = await beginReplay(kind);
      let rejectStop: (error: Error) => void = () => undefined;
      vi.mocked(client.browser.stopRecording).mockReturnValueOnce(
        new Promise((_resolve, reject) => {
          rejectStop = reject;
        }),
      );
      const stopping = store.getState().stop();
      expect(store.getState()).toMatchObject({ phase: "replaying", stopping: true });

      rejectStop(new Error("stop rejected during replay"));
      await stopping;
      expect(vi.mocked(sonner.toast.error).mock.calls.filter(([message]) => message === "stop rejected during replay")).toHaveLength(1);

      rejectInvoke(new Error(REPLAY_FAILURES[kind]));
      await launching;
      expect(vi.mocked(sonner.toast.error).mock.calls.filter(([message]) => message === REPLAY_FAILURES[kind])).toHaveLength(1);
      expect(store.getState()).toMatchObject({ phase: "idle", stopping: false });
    },
  );

  it.each(["rerecord", "recordAfter", "repick"] as const)(
    "stays quiet when Stop is pressed before ended on a rejected %s launch",
    async (kind) => {
      const { client, store, sonner, emit, launching, rejectInvoke } = await beginReplay(kind);
      await store.getState().stop();
      expect(client.browser.stopRecording).toHaveBeenCalledOnce();
      expect(store.getState().stopping).toBe(true);

      emit(ended("recording-2", 0));
      rejectInvoke(new Error(REPLAY_FAILURES[kind]));
      await launching;

      expect(sonner.toast.error).not.toHaveBeenCalled();
      expect(store.getState()).toMatchObject({ phase: "idle", stopping: false });
    },
  );

  it.each(["rerecord", "recordAfter", "repick"] as const)(
    "stays quiet and ends idle stopping false when a stopped %s invoke rejects without ended",
    async (kind) => {
      const { store, sonner, launching, rejectInvoke } = await beginReplay(kind);
      await store.getState().stop();
      expect(store.getState().stopping).toBe(true);

      rejectInvoke(new Error(REPLAY_FAILURES[kind]));
      await launching;

      expect(sonner.toast.error).not.toHaveBeenCalled();
      expect(store.getState()).toMatchObject({ phase: "idle", stopping: false });
    },
  );

  it("a stale rejection from an earlier launch does not toast over or change a newer recording", async () => {
    const { client, store, sonner, emit, launching, rejectInvoke } = await beginReplay("rerecord");
    emit(ended("recording-2", 0));
    const newerStatus: BrowserRecordingStatus = {
      recordingId: "recording-9",
      workspaceId: "ws",
      workflowId: "wf",
      operation: "record",
      anchorId: "selected-anchor",
    };
    vi.mocked(client.browser.startRecording).mockResolvedValueOnce(newerStatus);
    await store.getState().start(recordRequest, "New recording");
    emit(started(newerStatus));
    const before = store.getState();

    rejectInvoke(new Error("old failure"));
    await launching;

    expect(sonner.toast.error).not.toHaveBeenCalled();
    expect(store.getState()).toMatchObject({
      phase: "recording",
      recordingId: "recording-9",
      frameLabel: "New recording",
      stopping: false,
    });
    expect(store.getState().steps).toBe(before.steps);
  });

  it("a scoped discard keeps a rejected launch quiet and leaves the cleared slot idle", async () => {
    const { store, sonner, emit, launching, rejectInvoke } = await beginReplay("recordAfter");
    emit(ended("recording-2", 0));
    await store.getState().discardFor("ws", "wf");
    rejectInvoke(new Error(REPLAY_FAILURES.recordAfter));
    await launching;

    expect(sonner.toast.error).not.toHaveBeenCalled();
    expect(store.getState()).toMatchObject({
      phase: "idle",
      workflowId: null,
      recordingId: null,
      stopping: false,
    });
  });

  it("shows a start failure once when ended arrives before the invoke rejects", async () => {
    const { client, store, sonner, emit } = await harness();
    let rejectStart: (error: Error) => void = () => undefined;
    vi.mocked(client.browser.startRecording).mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectStart = reject;
      }),
    );
    const launching = store.getState().start(recordRequest, "My recording");
    await flush();
    emit(ended("recording-1", 0));
    expect(store.getState().phase).toBe("idle");

    rejectStart(new Error("The recording could not start: attach failed"));
    await launching;

    expect(sonner.toast.error).toHaveBeenCalledTimes(1);
    expect(sonner.toast.error).toHaveBeenCalledWith("The recording could not start: attach failed");
    expect(sonner.toast.success).not.toHaveBeenCalled();
    expect(store.getState()).toMatchObject({ phase: "idle", stopping: false });
  });

  it("shows a start failure once when the invoke rejects before ended", async () => {
    const { client, store, sonner, emit } = await harness();
    let rejectStart: (error: Error) => void = () => undefined;
    vi.mocked(client.browser.startRecording).mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectStart = reject;
      }),
    );
    const launching = store.getState().start(recordRequest, "My recording");
    await flush();
    rejectStart(new Error("attach failed"));
    await launching;

    expect(sonner.toast.error).toHaveBeenCalledTimes(1);
    expect(sonner.toast.error).toHaveBeenCalledWith("attach failed");
    expect(store.getState()).toMatchObject({ phase: "idle", stopping: false });

    emit(ended("recording-1", 0));
    expect(sonner.toast.error).toHaveBeenCalledTimes(1);
    expect(store.getState()).toMatchObject({ phase: "idle", stopping: false });
  });

  it("stays quiet and ends idle stopping false when start rejects after Stop during secret lookup", async () => {
    const { client, store, sonner } = await harness();
    let rejectStart: (error: Error) => void = () => undefined;
    vi.mocked(client.browser.startRecording).mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectStart = reject;
      }),
    );
    const launching = store.getState().start(recordRequest, "My recording");
    await flush();
    const stopping = store.getState().stop();
    expect(store.getState()).toMatchObject({ phase: "starting", stopping: true });

    rejectStart(new Error("the recording was cancelled"));
    await launching;
    await stopping;

    expect(sonner.toast.error).not.toHaveBeenCalled();
    expect(store.getState()).toMatchObject({ phase: "idle", stopping: false });
  });

  it("stays quiet when Stop is pressed before ended on a rejected start", async () => {
    const { client, store, sonner, emit } = await harness();
    let rejectStart: (error: Error) => void = () => undefined;
    vi.mocked(client.browser.startRecording).mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectStart = reject;
      }),
    );
    const launching = store.getState().start(recordRequest, "My recording");
    await flush();
    await store.getState().stop();
    emit(ended("recording-1", 0));
    rejectStart(new Error("the recording was cancelled"));
    await launching;

    expect(sonner.toast.error).not.toHaveBeenCalled();
    expect(store.getState()).toMatchObject({ phase: "idle", stopping: false });
  });
});
