import { create } from "zustand";
import { toast } from "sonner";
import useTabStore from "./TabStore";
import useWorkspaceSwitcherStore from "./WorkspaceSwitcherStore";
import { discardFor } from "./BrowserRecordingStore";
import { apiweave, IpcError } from "../utils/apiweaveClient";
import { describeThrownSaveError } from "../utils/workflowSaveFailure";
import { WorkflowSchema } from "@shared/zod-schemas/WorkflowSchema";
import type { Workflow } from "@shared/types/Workflow";
import type { PendingEdits } from "../types/PendingEdits";
import type { SettledEdits } from "../types/SettledEdits";
import type { WorkspaceTab } from "../types/WorkspaceTab";
import type { UnsavedChangesChoice } from "../types/UnsavedChangesChoice";

/**
 * The unsaved-changes guard in front of everything that throws a tab's work
 * away: closing it, signing out, and quitting the app.
 *
 * Only the active tab mounts a canvas; it registers itself here while mounted.
 * Every other tab's unsaved work is the draft its canvas left on the tab as it
 * unmounted (see `useCanvasPendingEdits`).
 */
interface PendingEditsState {
  /** Name of the workflow the unsaved-changes dialog is asking about. */
  promptFor: string | null;
  /** What the answer is needed for, as the question words it. */
  purpose: "closing" | "switching" | "reviewing";
  /** The work cannot be saved from here: only given up, or kept. */
  discardOnly: boolean;
  answer: (choice: UnsavedChangesChoice) => void;
}

const registered = new Map<string, PendingEdits>();
let resolvePrompt: ((choice: UnsavedChangesChoice) => void) | null = null;

const usePendingEditsStore = create<PendingEditsState>()((set) => ({
  promptFor: null,
  purpose: "closing",
  discardOnly: false,
  answer: (choice) => {
    const resolve = resolvePrompt;
    resolvePrompt = null;
    set({ promptFor: null });
    resolve?.(choice);
  },
}));

function ask(
  name: string,
  purpose: PendingEditsState["purpose"],
  discardOnly = false,
): Promise<UnsavedChangesChoice> {
  // One dialog at a time: a second close request supersedes the first.
  resolvePrompt?.("cancel");
  return new Promise((resolve) => {
    resolvePrompt = resolve;
    usePendingEditsStore.setState({ promptFor: name, purpose, discardOnly });
  });
}

/** Whether the user gives up what open editors and forms have not applied. */
export async function confirmDiscardUnapplied(
  names: string,
  purpose: "switching" | "reviewing",
): Promise<boolean> {
  return (await ask(names, purpose, true)) === "discard";
}

export function registerPendingEdits(
  workflowId: string,
  edits: PendingEdits,
): () => void {
  registered.set(workflowId, edits);
  return () => {
    if (registered.get(workflowId) === edits) registered.delete(workflowId);
  };
}

/**
 * Whether the workflow's mounted canvas still has unsaved edits; null when no
 * canvas is registered for it (the tab is closed or no canvas is showing it).
 */
export function isWorkflowUnsaved(workflowId: string): boolean | null {
  const edits = registered.get(workflowId);
  return edits === undefined ? null : edits.isUnsaved();
}

/**
 * Resolves whether the canvas may be thrown away. A pending auto-save is sent
 * first; whatever is still unsaved after that — auto-save off, or a save that
 * failed — is the user's call. "Save" that fails again keeps the canvas open.
 */
export async function settlePendingEdits(
  edits: PendingEdits,
  askUser: () => Promise<UnsavedChangesChoice>,
): Promise<boolean> {
  await edits.flush();
  if (!edits.isUnsaved()) return true;
  const choice = await askUser();
  if (choice === "cancel") return false;
  if (choice === "discard") return true;
  await edits.save();
  return !edits.isUnsaved();
}

const findTab = (id: string) =>
  useTabStore.getState().tabs.find((t) => t.id === id);

/**
 * Only this draft, and only while no canvas has taken over, is what the tab's
 * dirty mark describes. Re-opening the tab (and editing it) while the write was
 * in flight, or replacing the draft, leaves newer unsaved work that this save
 * did not include.
 */
function markCleanIfDraftSaved(id: string, draft: Workflow): void {
  const mounted = registered.get(id);
  if (mounted ? !mounted.isUnsaved() : findTab(id)?.draft === draft) {
    useTabStore.getState().markClean(id);
  }
}

function saveFailureCause(error: unknown): string {
  if (error instanceof IpcError && error.code === "conflict") {
    return "it was changed elsewhere since you edited it. Open it to choose which version to keep.";
  }
  return describeThrownSaveError(error) ?? "your changes are not saved";
}

/**
 * Saves a tab's draft without a canvas — the same update the canvas's explicit
 * save sends. A failure is reported and leaves the draft, and so the tab, as
 * they were.
 */
async function saveDraft(id: string): Promise<void> {
  const tab = findTab(id);
  if (!tab?.draft) return;
  const { draft } = tab;
  try {
    const saved = WorkflowSchema.parse(
      await apiweave.workflows.update(tab.workspaceId, tab.workflowId, {
        nodes: draft.nodes,
        edges: draft.edges,
        variables: draft.variables,
        browser: draft.browser ?? {},
        canvasLayout: draft.canvasLayout ?? null,
        selectedEnvironmentId: draft.selectedEnvironmentId ?? null,
        // The draft was cut from the tab's workflow at this revision; a
        // newer one on the server is someone else's edit, not ours to replace.
        expectedRevision: draft.rev,
      }),
    );
    useTabStore.getState().replaceTabWorkflow(id, saved);
    markCleanIfDraftSaved(id, draft);
  } catch (error) {
    toast.error(`Failed to save "${tab.name}" — ${saveFailureCause(error)}`, {
      id: `workflow-save-error-${id}`,
    });
  }
}

/** The mounted canvas, or else the draft an unmounted one left on the tab. */
export function pendingEditsFor(id: string): PendingEdits | undefined {
  const mounted = registered.get(id);
  if (mounted) return mounted;
  if (!findTab(id)?.draft) return undefined;
  return {
    flush: () => Promise.resolve(),
    isUnsaved: () => findTab(id)?.draft !== undefined,
    content: () => findTab(id)?.draft,
    save: () => saveDraft(id),
  };
}

interface DiscardTarget {
  readonly id: string;
  readonly workspaceId: string;
  readonly workflowId: string;
}

/** Whether the open branch has no such workflow, so nothing can save it. */
export async function isMissing(tab: WorkspaceTab): Promise<boolean> {
  try {
    await apiweave.workflows.get(tab.workspaceId, tab.workflowId);
    return false;
  } catch (error) {
    return error instanceof IpcError && error.code === "not_found";
  }
}

/** Unsaved work on a workflow the open branch lacks. */
async function cannotBeSaved(
  edits: PendingEdits,
  tab: WorkspaceTab | undefined,
): Promise<boolean> {
  return tab !== undefined && edits.isUnsaved() && (await isMissing(tab));
}

/** `settlePendingEdits` for a tab; `givenUp` is that tab when its work was given up. */
async function settleTab(
  edits: PendingEdits,
  tab: WorkspaceTab | undefined,
  purpose: PendingEditsState["purpose"],
): Promise<{ settled: boolean; givenUp: WorkspaceTab | undefined }> {
  let givenUp: WorkspaceTab | undefined;
  const settled = await settlePendingEdits(edits, async () => {
    const choice = await ask(tab?.name ?? "Untitled", purpose);
    givenUp = choice === "discard" ? tab : undefined;
    return choice;
  });
  return { settled, givenUp };
}

/**
 * Puts every tab's unsaved work to the user. Resolves to the tabs whose work
 * they gave up, or null when they kept a tab open.
 *
 * Before a switch, unsaved work on a workflow the open branch lacks is not
 * asked about: it cannot be saved here, and switching is how it gets saved.
 * It stays on its tab as a draft.
 */
async function settleTabs(
  tabIds: readonly string[],
  purpose: PendingEditsState["purpose"],
): Promise<{ discards: DiscardTarget[]; release: () => void } | null> {
  const beforeSwitch = purpose !== "closing";
  const discards: DiscardTarget[] = [];
  const holds: Array<() => void> = [];
  const release = (): void => {
    for (const hold of holds) hold();
  };
  // A canvas that stays open for a switch must not save meanwhile.
  const hold = async (edits: PendingEdits): Promise<void> => {
    const held = await edits.hold?.();
    if (held) holds.push(held);
  };
  for (const id of tabIds) {
    const edits = pendingEditsFor(id);
    if (!edits) continue;
    const tab = findTab(id);
    if (beforeSwitch && (await cannotBeSaved(edits, tab))) {
      await hold(edits);
      edits.keepDraft?.();
      continue;
    }
    const { settled, givenUp } = await settleTab(edits, tab, purpose);
    if (!settled) {
      release();
      return null;
    }
    if (givenUp !== undefined) {
      if (beforeSwitch) await hold(edits);
      discards.push({
        id,
        workspaceId: givenUp.workspaceId,
        workflowId: givenUp.workflowId,
      });
    }
  }
  return { discards, release };
}

async function discardRecordings(
  targets: readonly DiscardTarget[],
): Promise<void> {
  for (const target of targets) {
    try {
      await discardFor(target.workspaceId, target.workflowId);
    } catch {
      // Closing is never blocked by a discard confirmation; keep the
      // diagnostic static so no raw error or workflow detail leaks.
      console.warn("Recording discard could not be confirmed");
    }
  }
}

/** Whether the given tabs may close; prompts for each one with unsaved work. */
export async function confirmCloseTabs(
  tabIds: readonly string[],
): Promise<boolean> {
  const settled = await settleTabs(tabIds, "closing");
  if (settled === null) return false;
  await discardRecordings(settled.discards);
  return true;
}

/** Puts a tab that stays open back on the server's copy of its workflow. */
export async function revertTab(target: DiscardTarget): Promise<void> {
  try {
    const saved = WorkflowSchema.parse(
      await apiweave.workflows.get(target.workspaceId, target.workflowId),
    );
    const mounted = registered.get(target.id);
    if (mounted?.show) {
      mounted.show(saved);
    } else {
      useTabStore.getState().replaceTabWorkflow(target.id, saved);
      useTabStore.getState().markClean(target.id);
    }
  } catch (error) {
    // Not on this branch, or unreadable: either way nothing of the given-up
    // edits may stay behind to be saved, so the tab goes.
    useTabStore.getState().closeTab(target.id);
    if (!(error instanceof IpcError && error.code === "not_found")) {
      toast.error("A tab was closed because its workflow could not be read");
    }
  }
}

/**
 * The same questions before a workspace changes branch. The tabs stay open, so
 * nothing is thrown away yet: call `discard` once the switch has happened, or
 * `keep` when it was refused. Null when the user cancelled.
 */
export async function settleTabsForSwitch(
  tabIds: readonly string[],
  purpose: "switching" | "reviewing" = "switching",
): Promise<SettledEdits | null> {
  const settled = await settleTabs(tabIds, purpose);
  if (settled === null) return null;
  const { discards, release } = settled;
  return {
    keep: release,
    discard: async () => {
      for (const target of discards) await revertTab(target);
      release();
      await discardRecordings(discards);
    },
  };
}

/** Whether any open tab holds work that closing the page would lose. */
export function hasUnsavedEdits(): boolean {
  return useTabStore
    .getState()
    .tabs.some((tab) => pendingEditsFor(tab.id)?.isUnsaved() === true);
}

/**
 * The quit and sign-out path: every open tab, in every workspace, settled
 * before its work may be dropped.
 */
export function confirmCloseAll(): Promise<boolean> {
  return confirmCloseTabs(useTabStore.getState().tabs.map((t) => t.id));
}

// A save's toast acts for the canvas that raised it: after a branch change, by
// any route, its "Overwrite" would write that canvas's edits onto the other
// branch. A tab still unsaved raises it again on its next save.
useWorkspaceSwitcherStore.subscribe(({ statuses }, previous) => {
  const changed = [...statuses].some(([workspaceId, status]) => {
    const before = previous.statuses.get(workspaceId)?.branch;
    return before !== undefined && before !== status.branch;
  });
  if (!changed) return;
  for (const { id } of toast.getToasts()) {
    if (String(id).startsWith("workflow-save-error-")) toast.dismiss(id);
  }
});

export default usePendingEditsStore;
