import { IpcError } from "./apiweaveClient";

/**
 * What a project delete actually requires.
 *
 * `CollectionService.delete` refuses while any workflow is still attached
 * (`ConflictError`), so a delete never detaches a workflow: copy that promises
 * attached workflows "will be unassigned" describes an operation the app cannot
 * perform, and leads the user to confirm a delete that then fails.
 */
export const PROJECT_DELETE_REQUIRES_EMPTY =
  "A project can only be deleted when it has no workflows. Move or remove them first.";

/** The refusal, in the user's own terms — the service says "collection". */
export const PROJECT_DELETE_STILL_HAS_WORKFLOWS =
  "This project still has workflows. Move or remove them before deleting it.";

/**
 * The toast for a failed project delete. A conflict is the service refusing to
 * delete a project that still has workflows, and is worth saying plainly; any
 * other failure keeps its own message so the cause is not hidden behind it.
 */
export function projectDeleteFailureMessage(error: unknown): string {
  if (error instanceof IpcError && error.code === "conflict") {
    return PROJECT_DELETE_STILL_HAS_WORKFLOWS;
  }
  return error instanceof Error && error.message
    ? error.message
    : "Error deleting project";
}
