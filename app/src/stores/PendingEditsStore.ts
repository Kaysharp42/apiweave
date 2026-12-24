import { create } from "zustand";
import { toast } from "sonner";
import useTabStore from "./TabStore";
import { discardFor } from "./BrowserRecordingStore";
import { apiweave, IpcError } from "../utils/apiweaveClient";
import { describeThrownSaveError } from "../utils/workflowSaveFailure";
import { WorkflowSchema } from "@shared/zod-schemas/WorkflowSchema";
import type { Workflow } from "@shared/types/Workflow";
import type { PendingEdits } from "../types/PendingEdits";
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
  answer: (choice: UnsavedChangesChoice) => void;
}

const registered = new Map<string, PendingEdits>();
let resolvePrompt: ((choice: UnsavedChangesChoice) => void) | null = null;

const usePendingEditsStore = create<PendingEditsState>()((set) => ({
  promptFor: null,
  answer: (choice) => {
    const resolve = resolvePrompt;
    resolvePrompt = null;
    set({ promptFor: null });
    resolve?.(choice);
  },
}));

function ask(name: string): Promise<UnsavedChangesChoice> {
  // One dialog at a time: a second close request supersedes the first.
  resolvePrompt?.("cancel");
  return new Promise((resolve) => {
    resolvePrompt = resolve;
    usePendingEditsStore.setState({ promptFor: name });
  });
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
function pendingEditsFor(id: string): PendingEdits | undefined {
  const mounted = registered.get(id);
  if (mounted) return mounted;
  if (!findTab(id)?.draft) return undefined;
  return {
    flush: () => Promise.resolve(),
    isUnsaved: () => findTab(id)?.draft !== undefined,
    save: () => saveDraft(id),
  };
}

interface DiscardTarget {
  readonly workspaceId: string;
  readonly workflowId: string;
}

/** Whether the given tabs may close; prompts for each one with unsaved work. */
export async function confirmCloseTabs(
  tabIds: readonly string[],
): Promise<boolean> {
  const discards: DiscardTarget[] = [];
  const seen = new Set<string>();
  for (const id of tabIds) {
    const edits = pendingEditsFor(id);
    if (!edits) continue;
    const tab = findTab(id);
    const name = tab?.name ?? "Untitled";
    const settled = await settlePendingEdits(edits, async () => {
      const choice = await ask(name);
      if (choice === "discard" && tab !== undefined) {
        const key = `${tab.workspaceId}\0${tab.workflowId}`;
        if (!seen.has(key)) {
          seen.add(key);
          discards.push({ workspaceId: tab.workspaceId, workflowId: tab.workflowId });
        }
      }
      return choice;
    });
    if (!settled) return false;
  }
  for (const target of discards) {
    try {
      await discardFor(target.workspaceId, target.workflowId);
    } catch {
      // Closing is never blocked by a discard confirmation; keep the
      // diagnostic static so no raw error or workflow detail leaks.
      console.warn("Recording discard could not be confirmed");
    }
  }
  return true;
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

export default usePendingEditsStore;
