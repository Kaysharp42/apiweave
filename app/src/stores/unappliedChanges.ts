import type { UnappliedChanges } from "../types/UnappliedChanges";

/**
 * Editors and forms holding changes to a workspace's records that nothing has
 * applied or saved yet. Saved after the branch changed, they would land on the
 * other one, so an agent's switch waits while there are any.
 */
const open = new Set<UnappliedChanges>();

export function registerUnapplied(entry: UnappliedChanges): () => void {
  open.add(entry);
  return () => void open.delete(entry);
}

/** Every editor and form open over the workspace, changed or not. */
export function openIn(workspaceId: string): UnappliedChanges[] {
  return [...open].filter((entry) => entry.workspaceId === workspaceId);
}

export function unappliedIn(workspaceId: string): UnappliedChanges[] {
  return openIn(workspaceId).filter((entry) => entry.isUnapplied());
}

/**
 * Close these editors and forms, with nothing awaited, so that none of them can
 * still be applied or saved. Returns the workflows whose editor lost changes,
 * and the names of the forms that did.
 */
export function closeOpen(entries: readonly UnappliedChanges[]) {
  const workflows = new Set<string>();
  const forms: string[] = [];
  for (const { close, isUnapplied } of entries) {
    if (!close) continue;
    const changed = isUnapplied();
    if (changed && close.name) forms.push(close.name());
    else if (changed) workflows.add(close.workflowId ?? "");
    close.discard();
  }
  return { workflows, forms };
}
