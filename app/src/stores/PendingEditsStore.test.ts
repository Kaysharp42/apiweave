import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import usePendingEditsStore, {
  confirmCloseAll,
  confirmCloseTabs,
  registerPendingEdits,
  settlePendingEdits,
} from "./PendingEditsStore";
import useTabStore from "./TabStore";
import { discardFor } from "./BrowserRecordingStore";
import type { PendingEdits } from "../types/PendingEdits";
import type { UnsavedChangesChoice } from "../types/UnsavedChangesChoice";
import type { Workflow } from "@shared/types/Workflow";

vi.mock("./BrowserRecordingStore", () => ({ discardFor: vi.fn(async () => undefined) }));

/** A canvas whose unsaved state each save may or may not clear. */
function makeEdits(opts: { unsaved: boolean; flushSaves?: boolean; saveSaves?: boolean }) {
  const state = { unsaved: opts.unsaved };
  const edits: PendingEdits = {
    flush: vi.fn(async () => {
      if (opts.flushSaves) state.unsaved = false;
    }),
    isUnsaved: () => state.unsaved,
    save: vi.fn(async () => {
      if (opts.saveSaves) state.unsaved = false;
    }),
  };
  return edits;
}

const answer = (choice: UnsavedChangesChoice) => vi.fn(() => Promise.resolve(choice));

describe("settlePendingEdits", () => {
  it("closes without asking once the flushed auto-save leaves nothing unsaved", async () => {
    const edits = makeEdits({ unsaved: true, flushSaves: true });
    const ask = answer("cancel");
    expect(await settlePendingEdits(edits, ask)).toBe(true);
    expect(edits.flush).toHaveBeenCalledTimes(1);
    expect(ask).not.toHaveBeenCalled();
  });

  it("keeps the tab open on Cancel", async () => {
    const edits = makeEdits({ unsaved: true });
    expect(await settlePendingEdits(edits, answer("cancel"))).toBe(false);
    expect(edits.save).not.toHaveBeenCalled();
  });

  it("closes on Discard without saving", async () => {
    const edits = makeEdits({ unsaved: true });
    expect(await settlePendingEdits(edits, answer("discard"))).toBe(true);
    expect(edits.save).not.toHaveBeenCalled();
  });

  it("saves on Save and closes once the save took", async () => {
    const edits = makeEdits({ unsaved: true, saveSaves: true });
    expect(await settlePendingEdits(edits, answer("save"))).toBe(true);
    expect(edits.save).toHaveBeenCalledTimes(1);
  });

  it("stays open when Save fails", async () => {
    const edits = makeEdits({ unsaved: true, saveSaves: false });
    expect(await settlePendingEdits(edits, answer("save"))).toBe(false);
  });
});

describe("confirmCloseTabs", () => {
  const cleanups: (() => void)[] = [];
  afterEach(() => cleanups.splice(0).forEach((c) => c()));

  it("closes tabs with no mounted canvas without asking", async () => {
    expect(await confirmCloseTabs(["not-mounted"])).toBe(true);
    expect(usePendingEditsStore.getState().promptFor).toBeNull();
  });

  it("asks through the dialog store about a dirty mounted canvas", async () => {
    const edits = makeEdits({ unsaved: true });
    cleanups.push(registerPendingEdits("wf1", edits));

    const pending = confirmCloseTabs(["other", "wf1"]);
    await vi.waitFor(() =>
      expect(usePendingEditsStore.getState().promptFor).not.toBeNull(),
    );
    usePendingEditsStore.getState().answer("discard");

    expect(await pending).toBe(true);
    expect(usePendingEditsStore.getState().promptFor).toBeNull();
  });
});

describe("confirmCloseTabs recording discard", () => {
  const cleanups: (() => void)[] = [];

  function workflow(workflowId: string, workspaceId: string, name: string): Workflow {
    return {
      workflowId,
      workspaceId,
      name,
      nodes: [],
      edges: [],
      variables: {},
      selectedEnvironmentId: null,
      tags: [],
      nodeTemplates: [],
      rev: 1,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    } as Workflow;
  }

  function openTab(workflowId: string, workspaceId: string, name: string, edits: PendingEdits): void {
    useTabStore.getState().openTab(workflow(workflowId, workspaceId, name));
    cleanups.push(registerPendingEdits(workflowId, edits));
  }

  beforeEach(() => {
    useTabStore.setState({ tabs: [], activeTabIdByWorkspace: {} });
    vi.mocked(discardFor).mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanups.splice(0).forEach((cleanup) => cleanup());
    useTabStore.setState({ tabs: [], activeTabIdByWorkspace: {} });
  });

  it("awaits a confirmed Discard before confirmCloseAll resolves true", async () => {
    openTab("wf1", "ws1", "Orders", makeEdits({ unsaved: true }));
    let resolveDiscard: () => void = () => undefined;
    vi.mocked(discardFor).mockReturnValue(
      new Promise<void>((resolve) => (resolveDiscard = resolve)),
    );
    let closed = false;
    const closing = confirmCloseAll().then((ok) => {
      closed = ok;
      return ok;
    });
    await vi.waitFor(() => expect(usePendingEditsStore.getState().promptFor).toBe("Orders"));
    usePendingEditsStore.getState().answer("discard");

    await vi.waitFor(() => expect(discardFor).toHaveBeenCalledWith("ws1", "wf1"));
    expect(closed).toBe(false);
    resolveDiscard();
    expect(await closing).toBe(true);
  });

  it("Discard A then Cancel B discards nothing", async () => {
    openTab("wf1", "ws1", "Orders", makeEdits({ unsaved: true }));
    openTab("wf2", "ws2", "Invoices", makeEdits({ unsaved: true }));

    const closing = confirmCloseTabs(["wf1", "wf2"]);
    await vi.waitFor(() => expect(usePendingEditsStore.getState().promptFor).toBe("Orders"));
    usePendingEditsStore.getState().answer("discard");
    await vi.waitFor(() => expect(usePendingEditsStore.getState().promptFor).toBe("Invoices"));
    expect(discardFor).not.toHaveBeenCalled();
    usePendingEditsStore.getState().answer("cancel");

    expect(await closing).toBe(false);
    expect(discardFor).not.toHaveBeenCalled();
  });

  it("never discards for clean tabs, saves, flushed matches or no answer", async () => {
    // No registered edits at all.
    useTabStore.getState().openTab(workflow("clean", "ws1", "Clean"));
    expect(await confirmCloseTabs(["clean"])).toBe(true);
    expect(discardFor).not.toHaveBeenCalled();

    // A registered canvas whose pending flush already matches the saved copy.
    openTab("matched", "ws1", "Matched", makeEdits({ unsaved: true, flushSaves: true }));
    expect(await confirmCloseTabs(["matched"])).toBe(true);
    expect(discardFor).not.toHaveBeenCalled();

    // Save choice saves and closes without discarding.
    openTab("saved", "ws1", "Saved", makeEdits({ unsaved: true, saveSaves: true }));
    const saving = confirmCloseTabs(["saved"]);
    await vi.waitFor(() => expect(usePendingEditsStore.getState().promptFor).toBe("Saved"));
    usePendingEditsStore.getState().answer("save");
    expect(await saving).toBe(true);
    expect(discardFor).not.toHaveBeenCalled();

    // No answer yet: nothing is discarded, and a later cancel closes nothing.
    openTab("waiting", "ws1", "Waiting", makeEdits({ unsaved: true }));
    const waiting = confirmCloseTabs(["waiting"]);
    await vi.waitFor(() => expect(usePendingEditsStore.getState().promptFor).toBe("Waiting"));
    await Promise.resolve();
    expect(discardFor).not.toHaveBeenCalled();
    usePendingEditsStore.getState().answer("cancel");
    expect(await waiting).toBe(false);
    expect(discardFor).not.toHaveBeenCalled();
  });

  it("resolves closing true with a fixed diagnostic when discard fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.mocked(discardFor).mockRejectedValue(new Error("raw bridge detail should not leak"));
    openTab("wf1", "ws1", "Orders", makeEdits({ unsaved: true }));

    const closing = confirmCloseTabs(["wf1"]);
    await vi.waitFor(() => expect(usePendingEditsStore.getState().promptFor).toBe("Orders"));
    usePendingEditsStore.getState().answer("discard");

    expect(await closing).toBe(true);
    expect(discardFor).toHaveBeenCalledWith("ws1", "wf1");
    expect(warn).toHaveBeenCalledWith("Recording discard could not be confirmed");
    expect(warn.mock.calls.flat().join(" ")).not.toContain("raw bridge detail");
    warn.mockRestore();
  });
});
