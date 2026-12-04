import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import useTabStore from "../stores/TabStore";
import { trackSaveState } from "./trackSaveState";

const TAB_ID = "wf1";

const tab = () =>
  useTabStore.getState().tabs.find((candidate) => candidate.id === TAB_ID);

/** A save that has not answered yet, so the in-flight report can be observed. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(() => {
  useTabStore.setState({
    tabs: [
      {
        id: TAB_ID,
        workflowId: TAB_ID,
        workspaceId: "ws1",
        name: "Checkout",
        isDirty: true,
      },
    ],
    activeTabIdByWorkspace: { ws1: TAB_ID },
  });
});

describe("trackSaveState", () => {
  it("runs the save alone when the canvas has no tab", async () => {
    const run = vi.fn(async () => true);

    await expect(trackSaveState(undefined, run)).resolves.toBe(true);

    expect(run).toHaveBeenCalledTimes(1);
    expect(tab()?.saveState).toBeUndefined();
  });

  it("reports the save while it is in flight and clears it when it lands", async () => {
    const save = deferred<boolean>();

    const tracked = trackSaveState(TAB_ID, () => save.promise);
    expect(tab()?.saveState).toBe("saving");

    save.resolve(true);
    await expect(tracked).resolves.toBe(true);
    expect(tab()?.saveState).toBeUndefined();
  });

  it("reports a refused save as failed and leaves the edits unsaved", async () => {
    // `sendSave` returns false for every refusal: a conflict, a validation
    // error, and the destructive-autosave guard alike.
    const run = vi.fn(async () => false);

    await expect(trackSaveState(TAB_ID, run)).resolves.toBe(false);

    expect(tab()?.saveState).toBe("failed");
    // The reporting never marks anything clean: the canvas still holds edits
    // the server does not have.
    expect(tab()?.isDirty).toBe(true);
  });

  it("reports a save that throws as failed, and rethrows it", async () => {
    const failure = new Error("the canvas does not serialise");

    await expect(
      trackSaveState(TAB_ID, async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);

    expect(tab()?.saveState).toBe("failed");
    expect(tab()?.isDirty).toBe(true);
  });

  it("clears a previous failure when the next save succeeds", async () => {
    useTabStore.getState().setSaveState(TAB_ID, "failed");

    await expect(trackSaveState(TAB_ID, async () => true)).resolves.toBe(true);

    expect(tab()?.saveState).toBeUndefined();
  });

  it("reports the last of two queued saves", async () => {
    // As `saveWorkflow` chains them: the second starts once the first answers.
    const queue = (first: boolean, second: boolean) =>
      trackSaveState(TAB_ID, async () => first).then(() =>
        trackSaveState(TAB_ID, async () => second),
      );

    await queue(false, true);
    expect(tab()?.saveState).toBeUndefined();

    await queue(true, false);
    expect(tab()?.saveState).toBe("failed");
  });

  it("shows nothing in flight for a save still waiting its turn", async () => {
    const first = deferred<boolean>();
    const firstSave = trackSaveState(TAB_ID, () => first.promise);
    const secondRun = vi.fn(async () => true);
    const secondSave = firstSave.then(() => trackSaveState(TAB_ID, secondRun));

    expect(tab()?.saveState).toBe("saving");
    expect(secondRun).not.toHaveBeenCalled();

    first.resolve(false);
    await secondSave;
    expect(secondRun).toHaveBeenCalledTimes(1);
    expect(tab()?.saveState).toBeUndefined();
  });

  it("leaves another tab's report alone", async () => {
    useTabStore.setState((state) => ({
      ...state,
      tabs: [
        ...state.tabs,
        {
          id: "wf2",
          workflowId: "wf2",
          workspaceId: "ws1",
          name: "Billing",
          isDirty: false,
        },
      ],
    }));

    await trackSaveState(TAB_ID, async () => false);

    expect(
      useTabStore.getState().tabs.find((candidate) => candidate.id === "wf2")
        ?.saveState,
    ).toBeUndefined();
  });
});

/*
 * The wiring: every save the canvas sends (autosave, Save, Ctrl+S, the run's
 * pre-flush, Overwrite) goes through `saveWorkflow`, and `sendSave` is a
 * closure inside the component, so this is pinned on the source like the
 * other `WorkflowCanvas` invariants.
 */
const canvasSource = readFileSync(
  join(process.cwd(), "src/components/WorkflowCanvas.tsx"),
  "utf8",
);

describe("WorkflowCanvas save reporting", () => {
  it("reports every save through the tracking wrapper", () => {
    expect(canvasSource).toMatch(
      /trackSaveState\(workflowId, \(\) => sendSave\(silent, overwrite\)\)/,
    );
    // The wrapper is the only caller: no save can bypass the report.
    expect(canvasSource.match(/sendSave\(/g)).toHaveLength(1);
  });
});
