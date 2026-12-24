import type { AgentBranchChange } from "@shared/types/AgentBranchChange";
import useTabStore from "./TabStore";
import { isMissing, pendingEditsFor, revertTab } from "./PendingEditsStore";
import { closeOpen, openIn, unappliedIn } from "./unappliedChanges";
import { apiweave, git, IpcError } from "../utils/apiweaveClient";
import { agentName } from "../utils/agentName";
import { closeDetachedTab } from "../utils/closeDetachedTab";
import { warnNotKept } from "../utils/warnNotKept";
import type { AgentSwitchHold } from "../types";
import type { UnappliedChanges } from "../types/UnappliedChanges";
import type { WorkspaceTab } from "../types/WorkspaceTab";

/**
 * A workspace's canvases are kept from saving between telling main that nothing
 * is unsaved, so that an agent may change its records, and main saying that step
 * has ended. A merge takes several such steps, one after another.
 */
const holds = new Map<string, AgentSwitchHold>();
const ending = new Map<string, Promise<void>>();

export const isHeldForAgent = (workspaceId: string | null | undefined): boolean =>
  holds.get(workspaceId ?? "")?.holding === true;

const tabsOf = (workspaceId: string) =>
  useTabStore
    .getState()
    .tabs.filter((tab) => tab.workspaceId === workspaceId);

const openBranch = (workspaceId: string): Promise<string | null> =>
  git.status(workspaceId).then(
    (status) => (status.tracked ? status.branch : null),
    () => null,
  );

/** The agent's change, which main sends before it says the switch ended. */
export function noteAgentBranch(change: AgentBranchChange): void {
  const hold = holds.get(change.workspaceId);
  if (hold) hold.change = change;
}

/** A canvas was refused a save while held. */
export function noteSkippedSave(workspaceId: string, workflowId: string): void {
  holds.get(workspaceId)?.skipped.add(workflowId);
}

/**
 * Whether a workflow gone from a held workspace's branch still has work on
 * screen. Its tab stays then, for the end of the switch to deal with.
 */
export function keptWhileHeld(workspaceId: string, workflowId: string): boolean {
  return (
    isHeldForAgent(workspaceId) &&
    (pendingEditsFor(workflowId)?.isUnsaved() === true ||
      unappliedIn(workspaceId).some(
        (entry) => entry.close?.workflowId === workflowId,
      ))
  );
}

function release(workspaceId: string, hold: AgentSwitchHold): void {
  if (holds.get(workspaceId) === hold) holds.delete(workspaceId);
}

/** Release, and send the saves refused meanwhile: only for the same content. */
async function releaseAndSave(
  workspaceId: string,
  hold: AgentSwitchHold,
): Promise<void> {
  release(workspaceId, hold);
  for (const id of hold.skipped) {
    const edits = pendingEditsFor(id);
    if (edits?.isUnsaved()) await edits.save();
  }
}

/** Once held, no save starts; one already on its way is waited for. */
async function savesInProgress(workspaceId: string): Promise<void> {
  for (const tab of tabsOf(workspaceId))
    await pendingEditsFor(tab.id)?.settled?.();
}

/** The workflow's revision on the open branch: null when it has none such. */
const revisionOf = (tab: WorkspaceTab): Promise<number | null> =>
  apiweave.workflows.get(tab.workspaceId, tab.workflowId).then(
    (workflow) => workflow.rev,
    (error: unknown) =>
      error instanceof IpcError && error.code === "not_found" ? null : -1,
  );

async function readRevisions(
  workspaceId: string,
  hold: AgentSwitchHold,
): Promise<void> {
  for (const tab of tabsOf(workspaceId)) {
    const revision = await revisionOf(tab);
    hold.revisions.set(tab.workflowId, revision);
    if (revision === null && pendingEditsFor(tab.id)?.isUnsaved())
      hold.missing.add(tab.id);
  }
}

/** Every tab and editor, with nothing awaited: true holds until the switch ends. */
function nothingUnsaved(workspaceId: string, hold: AgentSwitchHold): boolean {
  return (
    !hold.ended &&
    unappliedIn(workspaceId).length === 0 &&
    tabsOf(workspaceId).every(
      (tab) =>
        hold.missing.has(tab.id) || !pendingEditsFor(tab.id)?.isUnsaved(),
    )
  );
}

/**
 * Whether an agent may open another branch of the workspace: pending auto-saves
 * are sent and the user is asked nothing, so any work still unsaved says no.
 * Work on a workflow the open branch lacks does not count, as when the user
 * switches: it stays on its tab.
 */
export async function settleForAgent(workspaceId: string): Promise<boolean> {
  // What the last step changed is dealt with before this one is answered.
  await ending.get(workspaceId);
  const previous = holds.get(workspaceId);
  if (previous) release(workspaceId, previous);
  const hold: AgentSwitchHold = {
    branch: null,
    change: null,
    holding: false,
    ended: false,
    skipped: new Set(previous?.skipped),
    revisions: new Map(),
    missing: new Set(),
  };
  holds.set(workspaceId, hold);
  let saved = false;
  try {
    hold.branch = await openBranch(workspaceId);
    for (const tab of tabsOf(workspaceId))
      await pendingEditsFor(tab.id)?.flush();
    hold.holding = true;
    await savesInProgress(workspaceId);
    await readRevisions(workspaceId, hold);
    saved = nothingUnsaved(workspaceId, hold);
    if (saved)
      for (const id of hold.missing) pendingEditsFor(id)?.keepDraft?.();
    return saved;
  } finally {
    // No switch follows a "no", so the branch is the same one.
    if (!saved) await releaseAndSave(workspaceId, hold);
  }
}

/** The workflows of open tabs that read differently than when last answered. */
async function changedWorkflows(
  workspaceId: string,
  hold: AgentSwitchHold,
): Promise<Set<string>> {
  const changed = new Set<string>();
  for (const tab of tabsOf(workspaceId)) {
    const before = hold.revisions.get(tab.workflowId);
    if (before !== undefined && before !== (await revisionOf(tab)))
      changed.add(tab.workflowId);
  }
  return changed;
}

/** Close the editors and forms opened on a record that has changed since. */
async function closeStale(workspaceId: string, changed: ReadonlySet<string>) {
  const stale: UnappliedChanges[] = [];
  for (const entry of openIn(workspaceId)) {
    const { close } = entry;
    if (!close) continue;
    const isStale = close.name
      ? await close.changed?.()
      : changed.has(close.workflowId ?? "");
    if (isStale) stale.push(entry);
  }
  return closeOpen(stale);
}

/**
 * A canvas whose workflow another branch holds differently takes that copy.
 * Returns the workflows that lost edits to it.
 */
async function replaceCanvases(
  workspaceId: string,
  hold: AgentSwitchHold,
  changed: ReadonlySet<string>,
): Promise<string[]> {
  const lost: string[] = [];
  for (const tab of tabsOf(workspaceId)) {
    const edits = pendingEditsFor(tab.id);
    if (!changed.has(tab.workflowId) || hold.missing.has(tab.id)) continue;
    if (!edits?.isUnsaved()) continue;
    // Nothing there to take its place: it stays on its tab.
    if (await isMissing(tab)) {
      edits.keepDraft?.();
      hold.skipped.delete(tab.workflowId);
      continue;
    }
    lost.push(tab.workflowId);
    await revertTab({ id: tab.id, workspaceId, workflowId: tab.workflowId });
    hold.skipped.delete(tab.workflowId);
  }
  return lost;
}

/** Why something was not kept: another branch opened, or main's changes came in. */
async function reasonFor(
  workspaceId: string,
  { change }: AgentSwitchHold,
): Promise<string> {
  if (change && change.branch !== change.previousBranch)
    return `${agentName(change.agent)} opened ${change.branch} while you were typing`;
  const [status, atWork] = await Promise.all([
    git.status(workspaceId),
    git.agentAtWork(workspaceId).catch(() => null),
  ]);
  const agent = atWork ? agentName(atWork.agent) : "an agent";
  return `${agent} brought ${status.baseBranch}'s changes into ${status.branch} while you were typing`;
}

/**
 * One rule, however the step ended: what was opened on a record that has
 * changed is closed, and everything else is kept. A canvas edit over a changed
 * record gives way to another branch's copy; on the same branch it is sent, and
 * meets the revision conflict.
 */
async function finish(
  workspaceId: string,
  hold: AgentSwitchHold,
): Promise<void> {
  const { change } = hold;
  // With no branch opened by the agent, another one open is the user's doing,
  // who settled their own work.
  if (change === null && (await openBranch(workspaceId)) !== hold.branch) {
    release(workspaceId, hold);
    return;
  }
  const changed = await changedWorkflows(workspaceId, hold);
  const names = new Map(
    tabsOf(workspaceId).map((tab) => [tab.workflowId, tab.name]),
  );
  const { workflows, forms } = await closeStale(workspaceId, changed);
  // Kept open only for the editor just closed, on a workflow that is gone.
  for (const tab of tabsOf(workspaceId)) {
    if (!workflows.has(tab.workflowId)) continue;
    if (!pendingEditsFor(tab.id)?.isUnsaved() && (await isMissing(tab)))
      closeDetachedTab(tab.id);
  }
  if (change && change.branch !== change.previousBranch) {
    for (const id of await replaceCanvases(workspaceId, hold, changed))
      workflows.add(id);
  }
  await releaseAndSave(workspaceId, hold);
  const lost = [...workflows].map((id) => names.get(id) ?? "a workflow");
  if (lost.length + forms.length === 0) return;
  warnNotKept(
    [...new Set([...lost, ...forms])],
    await reasonFor(workspaceId, hold),
  );
}

/** Main's step succeeded, failed or was given up. */
export function editsSettleEnded(workspaceId: string): Promise<void> {
  const hold = holds.get(workspaceId);
  if (!hold || hold.ended) return Promise.resolve();
  hold.ended = true;
  const done = finish(workspaceId, hold);
  ending.set(
    workspaceId,
    done.catch(() => undefined),
  );
  return done;
}
