import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Toaster, toast } from "sonner";
import type { AgentBranchChange } from "@shared/types/AgentBranchChange";
import { LeaveBranchDialog } from "../LeaveBranchDialog";
import { UnsavedChangesDialog } from "../UnsavedChangesDialog";
import { useAgentBranchNotice } from "../../../hooks/useAgentBranchNotice";
import usePendingEditsStore, {
  registerPendingEdits,
} from "../../../stores/PendingEditsStore";
import {
  editsSettleEnded,
  isHeldForAgent,
  noteAgentBranch,
  noteSkippedSave,
  settleForAgent,
} from "../../../stores/AgentSwitchHold";
import { NodePaletteSection } from "../NodePaletteSection";
import { DESKTOP_WORKFLOW } from "../../../../e2e/fixtures/desktop";
import { openWorkspaceBranch } from "../../../utils/openWorkspaceBranch";
import { useCreateBranch } from "../../../hooks/useCreateBranch";
import { apiweave, IpcError } from "../../../utils/apiweaveClient";
import { WorkflowJsonEditor } from "../../WorkflowJsonEditor";
import { EnvironmentForm } from "../EnvironmentForm";
import { PromptDialog } from "../../molecules/PromptDialog";
import useTabStore from "../../../stores/TabStore";
import { installGitBridge, trackedStatus } from "../../../__tests__/gitFixtures";

const SHOP = { workspaceId: "ws-1", name: "Shop API" };
let workspaces = [SHOP];
vi.mock("../../../contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({ availableWorkspaces: workspaces }),
}));

const BRANCH = "feat/checkout-v2";

// Sonner captures the pointer on a toast, which jsdom cannot.
Element.prototype.setPointerCapture ??= () => undefined;

function Harness() {
  useAgentBranchNotice();
  return (
    <>
      <Toaster />
      <LeaveBranchDialog />
      <UnsavedChangesDialog />
    </>
  );
}

function setup() {
  let announce: (change: AgentBranchChange) => void = () => undefined;
  const git = installGitBridge(trackedStatus({ branch: BRANCH }), {
    onAgentBranch: (callback) => {
      announce = callback;
      return () => undefined;
    },
    agentAtWork: vi.fn(async () => ({
      agent: "claude-code",
      at: new Date(Date.now() - 20_000).toISOString(),
      workflowName: "Checkout",
    })),
  });
  const view = render(<Harness />);
  const change = (patch: Partial<AgentBranchChange>): void =>
    act(() =>
      announce({
        workspaceId: "ws-1",
        agent: "claude-code",
        branch: BRANCH,
        previousBranch: "main",
        created: true,
        merged: false,
        ...patch,
      }),
    );
  return { ...git, change, view };
}

/** Tabs of ws-1 with a canvas each; `dirty` is edited by the test. */
function openTabs(...ids: string[]) {
  useTabStore.setState({
    tabs: ids.map((id) => ({ id, workflowId: id, workspaceId: "ws-1", name: id })),
  } as never);
  const canvases = ids.map((id) => {
    const canvas = {
      dirty: false,
      release: vi.fn(),
      flush: vi.fn(async () => undefined),
      save: vi.fn(async () => undefined),
      show: vi.fn(),
    };
    const unregister = registerPendingEdits(id, {
      flush: () => canvas.flush(),
      isUnsaved: () => canvas.dirty,
      save: () => canvas.save(),
      hold: async () => canvas.release,
      show: canvas.show,
    });
    return { canvas, unregister };
  });
  return {
    canvases: canvases.map((entry) => entry.canvas),
    close: () => canvases.forEach((entry) => entry.unregister()),
  };
}

describe("an agent and the open branch", () => {
  let release: (() => void) | undefined;
  afterEach(async () => {
    await editsSettleEnded("ws-1");
    workspaces = [SHOP];
    vi.restoreAllMocks();
    release?.();
    release = undefined;
    toast.dismiss();
    usePendingEditsStore.getState().answer("cancel");
    useTabStore.setState({ tabs: [] });
    vi.unstubAllGlobals();
  });

  it("says where the agent took the workspace until the branch changes again", async () => {
    const { change, push, view } = setup();
    const said = () => screen.getByText(/Shop API is now on/);

    change({});
    expect(await screen.findByText("Claude Code started a branch")).toBeInTheDocument();
    expect(said()).toHaveTextContent(
      `Shop API is now on ${BRANCH}, started from main. Your work on main stays there.`,
    );

    // The app's order: the status first, the agent's change a moment later.
    act(() => push(trackedStatus({ branch: "fix/vat" })));
    await act(() => new Promise((resolve) => setTimeout(resolve, 60)));
    change({ branch: "fix/vat", previousBranch: BRANCH, created: false });
    await waitFor(() =>
      expect(said()).toHaveTextContent(
        `Shop API is now on fix/vat. Your work on ${BRANCH} stays there.`,
      ),
    );
    expect(screen.getByText("Claude Code switched branch")).toBeInTheDocument();

    act(() => push(trackedStatus({ branch: "main" })));
    change({ branch: "main", previousBranch: "fix/vat", created: false, merged: true });
    expect(await screen.findByText("Claude Code merged a branch")).toBeInTheDocument();
    expect(screen.getByText(/is now part of/)).toHaveTextContent(
      "fix/vat is now part of main in Shop API.",
    );
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /Switch back/ })).not.toBeInTheDocument(),
    );

    workspaces = [{ workspaceId: "ws-2", name: "Other" }];
    view.rerender(<Harness />);
    await waitFor(() =>
      expect(screen.queryByText("Claude Code merged a branch")).not.toBeInTheDocument(),
    );
  });

  it("asks about the working agent before asking about unsaved edits", async () => {
    const user = userEvent.setup();
    const { bridge, change } = setup();
    const tabs = openTabs("Checkout");
    release = tabs.close;
    tabs.canvases[0]!.dirty = true;
    change({});

    const back = await screen.findByRole("button", { name: "Switch back to main" });
    await user.click(back);
    expect(await screen.findByRole("dialog")).toHaveTextContent(
      `It last worked on Checkout 20 seconds ago on ${BRANCH}.`,
    );
    expect(screen.getByRole("dialog")).toHaveTextContent(
      `If you switch to main, its next change is refused instead of landing there. It may then switch back to ${BRANCH}.`,
    );
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Stay on this branch" })).toHaveFocus(),
    );

    await user.click(screen.getByRole("button", { name: "Stay on this branch" }));
    expect(bridge.switchBranch).not.toHaveBeenCalled();

    // The notice is still there to be used.
    await user.click(screen.getByRole("button", { name: "Switch back to main" }));
    await user.click(await screen.findByRole("button", { name: "Switch to main" }));
    expect(await screen.findByText("Unsaved changes")).toBeInTheDocument();
  });

  it("asks before creating a branch, and drops the question once the branch changes", async () => {
    const { bridge, push } = setup();
    const onCreated = vi.fn();
    const { result } = renderHook(() => useCreateBranch("ws-1", BRANCH, onCreated));

    act(() => void result.current.create("fix/vat", BRANCH));
    expect(
      await screen.findByRole("button", { name: "Stay on this branch" }),
    ).toBeInTheDocument();

    act(() => push(trackedStatus({ branch: "main" })));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(result.current.creating).toBe(false));
    expect(bridge.createBranch).not.toHaveBeenCalled();
  });

  const agentOpens = (patch: Partial<AgentBranchChange>): void =>
    noteAgentBranch({
      workspaceId: "ws-1",
      agent: "claude-code",
      branch: "fix/vat",
      previousBranch: "main",
      created: false,
      merged: false,
      ...patch,
    });

  it("holds every canvas from a saved answer until main says the switch ended", async () => {
    installGitBridge(trackedStatus({ branch: "main" }));
    const tabs = openTabs("wf-a", "wf-b");
    release = tabs.close;
    const [a, b] = tabs.canvases;

    // One tab is edited while the other is still being saved.
    b!.flush.mockImplementationOnce(async () => {
      a!.dirty = true;
    });
    expect(await settleForAgent("ws-1")).toBe(false);
    expect(isHeldForAgent("ws-1")).toBe(false);
    a!.dirty = false;

    // Refused by git: held until then, and a save skipped meanwhile is sent.
    expect(await settleForAgent("ws-1")).toBe(true);
    expect(isHeldForAgent("ws-1")).toBe(true);
    a!.dirty = true;
    noteSkippedSave("ws-1", "wf-a");
    await editsSettleEnded("ws-1");
    expect(a!.save).toHaveBeenCalledOnce();
    expect(isHeldForAgent("ws-1")).toBe(false);
    a!.dirty = false;

    // Given up while the window is still at work: nothing stays held.
    b!.flush.mockImplementationOnce(async () => {
      await editsSettleEnded("ws-1");
      return undefined;
    });
    expect(await settleForAgent("ws-1")).toBe(false);
    expect(isHeldForAgent("ws-1")).toBe(false);
  });

  it("keeps edits made while held on a new branch, and says which it drops on another", async () => {
    installGitBridge(trackedStatus({ branch: "main" }));
    const warning = vi.spyOn(toast, "warning");
    const tabs = openTabs("wf-a", "wf-gone", "wf-c");
    release = tabs.close;
    const [a, gone, c] = tabs.canvases;
    const revs: Record<string, number> = {};
    vi.spyOn(apiweave.workflows, "get").mockImplementation(async (_ws, id) => {
      if (id === "wf-gone" && revs[id]) throw new IpcError("not_found", "gone");
      return { ...DESKTOP_WORKFLOW, workflowId: id, rev: revs[id] ?? 1 } as never;
    });
    const onApply = vi.fn();
    const onClose = vi.fn();
    const editor = () => (
      <WorkflowJsonEditor
        open
        workspaceId="ws-1"
        workflowId="wf-c"
        workflowJson={{ nodes: [], edges: [] }}
        onApply={onApply}
        onClose={onClose}
      />
    );
    const user = userEvent.setup();

    // Created: the content is the same, so everything is kept.
    expect(await settleForAgent("ws-1")).toBe(true);
    const view = render(editor());
    await user.type(screen.getAllByRole("textbox")[0]!, "x");
    a!.dirty = true;
    noteSkippedSave("ws-1", "wf-a");
    agentOpens({ created: true });
    await editsSettleEnded("ws-1");
    expect(a!.save).toHaveBeenCalledOnce();
    expect(a!.show).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(warning).not.toHaveBeenCalled();
    view.unmount();
    a!.dirty = false;

    // Another branch with the same records: the editor may stay open.
    expect(await settleForAgent("ws-1")).toBe(true);
    const same = render(editor());
    agentOpens({});
    await editsSettleEnded("ws-1");
    expect(onClose).not.toHaveBeenCalled();
    expect(warning).not.toHaveBeenCalled();
    same.unmount();

    expect(await settleForAgent("ws-1")).toBe(true);
    render(editor());
    await user.type(screen.getAllByRole("textbox")[0]!, "x");
    a!.dirty = true;
    gone!.dirty = true;
    a!.save.mockClear();
    noteSkippedSave("ws-1", "wf-a");
    Object.assign(revs, { "wf-a": 2, "wf-c": 2, "wf-gone": 2 });
    agentOpens({});
    await act(() => editsSettleEnded("ws-1"));
    expect(a!.show).toHaveBeenCalled();
    expect(a!.save).not.toHaveBeenCalled();
    expect(c!.show).not.toHaveBeenCalled();
    // The editor closes without applying its draft.
    expect(onClose).toHaveBeenCalled();
    expect(onApply).not.toHaveBeenCalled();
    // A workflow the branch lacks stays on its tab, so it is not named.
    expect(warning).toHaveBeenCalledExactlyOnceWith(
      "Your last edits to wf-c and wf-a were not kept, because Claude Code opened fix/vat while you were typing.",
      expect.anything(),
    );
  });

  it("counts changes not yet applied or saved by an editor or a form", async () => {
    const user = userEvent.setup();
    installGitBridge(trackedStatus());
    const forms = [
      <WorkflowJsonEditor
        key="json"
        open
        workspaceId="ws-1"
        workflowJson={{ nodes: [], edges: [] }}
        onApply={() => undefined}
        onClose={() => undefined}
      />,
      <EnvironmentForm
        key="environment"
        workspaceId="ws-1"
        environment={{ environmentId: "env-1", name: "Staging", variables: {} } as never}
        onSubmit={() => undefined}
        onCancel={() => undefined}
      />,
      <PromptDialog
        key="rename"
        open
        workspaceId="ws-1"
        defaultValue="Checkout"
        onClose={() => undefined}
        onSubmit={() => undefined}
      />,
    ];
    for (const form of forms) {
      const view = render(form);
      expect(await settleForAgent("ws-1")).toBe(true);
      await user.type(screen.getAllByRole("textbox")[0]!, "x");
      expect(await settleForAgent("ws-1")).toBe(false);
      view.unmount();
    }

    // A variable being edited counts too, before and after its own Save.
    render(
      <EnvironmentForm
        workspaceId="ws-1"
        environment={{ environmentId: "env-1", name: "Staging", variables: { HOST: "a" } } as never}
        onSubmit={() => undefined}
        onCancel={() => undefined}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Edit variable" }));
    expect(await settleForAgent("ws-1")).toBe(true);
    await user.type(screen.getByPlaceholderText("Edit value"), "b");
    expect(await settleForAgent("ws-1")).toBe(false);
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await settleForAgent("ws-1")).toBe(false);
  });

  it("closes a form opened under the hold, unsaved, when another branch opens", async () => {
    installGitBridge(trackedStatus({ branch: "main" }));
    const warning = vi.spyOn(toast, "warning");
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const onCancel = vi.fn();
    const form = () => (
      <EnvironmentForm
        workspaceId="ws-1"
        environment={{ environmentId: "env-1", name: "Staging", variables: {} } as never}
        onSubmit={onSubmit}
        onCancel={onCancel}
      />
    );
    const stored = { environmentId: "env-1", name: "Staging", variables: {} };
    const list = vi
      .spyOn(apiweave.environments, "list")
      .mockResolvedValue({ items: [stored], total: 1 } as never);
    const typeUnderHold = async (change: Partial<AgentBranchChange>) => {
      expect(await settleForAgent("ws-1")).toBe(true);
      const view = render(form());
      await user.type(screen.getByDisplayValue("Staging"), "x");
      agentOpens(change);
      await act(() => editsSettleEnded("ws-1"));
      view.unmount();
    };

    await typeUnderHold({ created: true });
    expect(onCancel).not.toHaveBeenCalled();
    expect(warning).not.toHaveBeenCalled();

    list.mockResolvedValue({
      items: [{ ...stored, description: "From main" }],
      total: 1,
    } as never);
    await typeUnderHold({ merged: true, branch: "main", previousBranch: "fix/vat" });
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(warning).toHaveBeenCalledExactlyOnceWith(
      "Your last edit to Staging was not kept, because Claude Code opened main while you were typing.",
      expect.anything(),
    );
  });

  it("closes a clean editor whose record changed, and asks before the user's own switch gives an edit up", async () => {
    installGitBridge(trackedStatus({ branch: "main" }));
    const warning = vi.spyOn(toast, "warning");
    const tabs = openTabs("wf-c");
    release = tabs.close;
    let rev = 1;
    vi.spyOn(apiweave.workflows, "get").mockImplementation(
      async () => ({ ...DESKTOP_WORKFLOW, workflowId: "wf-c", rev }) as never,
    );
    const onApply = vi.fn();
    const onClose = vi.fn();
    const editor = (nodes: unknown[]) => (
      <WorkflowJsonEditor
        open
        workspaceId="ws-1"
        workflowId="wf-c"
        workflowJson={{ nodes, edges: [] }}
        onApply={onApply}
        onClose={onClose}
      />
    );
    const user = userEvent.setup();

    // The workflow changing under an untouched editor is not an edit of it.
    const view = render(editor([]));
    view.rerender(editor([{ id: "a" }]));
    expect(await settleForAgent("ws-1")).toBe(true);
    rev = 2;
    agentOpens({});
    await act(() => editsSettleEnded("ws-1"));
    expect(onClose).toHaveBeenCalledOnce();
    expect(warning).not.toHaveBeenCalled();
    view.unmount();

    // The notice's "Switch back" works over the editor.
    onClose.mockClear();
    const git = installGitBridge(trackedStatus({ branch: "main" }));
    render(<UnsavedChangesDialog />);
    render(editor([]));
    await user.type(screen.getAllByRole("textbox")[0]!, "x");
    const switching = () => openWorkspaceBranch("ws-1", "main", "fix/vat");

    let opened = switching();
    const asked = await screen.findByText(
      '"wf-c" has changes that are not applied or saved. Discard them before switching?',
    );
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await opened).toBe(false);
    expect(git.bridge.switchBranch).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    await waitFor(() => expect(asked).not.toBeInTheDocument());

    opened = switching();
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    expect(await opened).toBe(true);
    expect(onClose).toHaveBeenCalledOnce();
    expect(onApply).not.toHaveBeenCalled();
    expect(warning).not.toHaveBeenCalled();
  });

  it("closes only what changed when main's changes are imported, and says so once over a merge's steps", async () => {
    installGitBridge(trackedStatus({ branch: "feat/x" }), {
      agentAtWork: async () => ({
        agent: "claude-code",
        at: new Date().toISOString(),
        workflowName: null,
      }),
    });
    const warning = vi.spyOn(toast, "warning");
    const tabs = openTabs("wf-a", "wf-c");
    release = tabs.close;
    let rev = 1;
    vi.spyOn(apiweave.workflows, "get").mockImplementation(
      async (_ws, id) =>
        ({ ...DESKTOP_WORKFLOW, workflowId: id, rev: id === "wf-c" ? rev : 1 }) as never,
    );
    const close = { "wf-a": vi.fn(), "wf-c": vi.fn() };
    const user = userEvent.setup();

    expect(await settleForAgent("ws-1")).toBe(true);
    for (const id of ["wf-a", "wf-c"] as const) {
      const view = render(
        <WorkflowJsonEditor
          open
          workspaceId="ws-1"
          workflowId={id}
          workflowJson={{ nodes: [], edges: [] }}
          onApply={() => undefined}
          onClose={close[id]}
        />,
      );
      close[id].mockImplementation(() => view.unmount());
    }
    // Only wf-c's editor is edited: the last one opened.
    await user.type(screen.getAllByRole("textbox").at(-1)!, "x");
    rev = 2;
    await act(() => editsSettleEnded("ws-1"));
    // The merge's next step, with nothing further changed.
    expect(await settleForAgent("ws-1")).toBe(true);
    await act(() => editsSettleEnded("ws-1"));
    expect(close["wf-c"]).toHaveBeenCalled();
    expect(close["wf-a"]).not.toHaveBeenCalled();
    expect(warning).toHaveBeenCalledExactlyOnceWith(
      "Your last edit to wf-c was not kept, because Claude Code brought main's changes into feat/x while you were typing.",
      expect.anything(),
    );
  });

  it("counts a preset rename still being typed", async () => {
    const user = userEvent.setup();
    installGitBridge(trackedStatus());
    render(
      <NodePaletteSection
        section={
          {
            key: "presets",
            title: "Presets",
            icon: () => null,
            nodes: [{ presetId: "p-1", label: "Auth", type: "http-request" }],
          } as never
        }
        workspaceId="ws-1"
        onDragStart={() => undefined}
        onSelect={() => undefined}
        onRenamePreset={() => undefined}
        onDeletePreset={() => undefined}
        defaultOpen
      />,
    );
    await user.click(screen.getByRole("button", { name: /rename/i }));
    expect(await settleForAgent("ws-1")).toBe(true);
    await user.type(screen.getByRole("textbox", { name: "New name for Auth" }), "x");
    expect(await settleForAgent("ws-1")).toBe(false);
    await user.keyboard("{Escape}");
    expect(await settleForAgent("ws-1")).toBe(true);
  });
});
