import { ConfirmDialog } from "./ConfirmDialog";
import { PROJECT_DELETE_REQUIRES_EMPTY } from "../../utils/projectDeletion";
import type { ProjectDeleteDialogProps } from "../../types";

/**
 * The confirmation for deleting a project, shared by the sidebar's row menu and
 * the Projects dialog so neither can drift back to a claim the service does not
 * honour: `CollectionService.delete` refuses while workflows are still attached,
 * so the dialog must not promise they will be unassigned.
 */
export function ProjectDeleteDialog({
  open,
  projectName,
  onClose,
  onConfirm,
}: ProjectDeleteDialogProps) {
  return (
    <ConfirmDialog
      open={open}
      onClose={onClose}
      onConfirm={onConfirm}
      title="Delete project"
      message={
        <span>
          {projectName === undefined ? (
            <>Delete this project? </>
          ) : (
            <>
              Delete project{" "}
              <strong className="text-text-primary">
                &quot;{projectName}&quot;
              </strong>
              ?{" "}
            </>
          )}
          {PROJECT_DELETE_REQUIRES_EMPTY} This cannot be undone.
        </span>
      }
      confirmLabel="Delete"
      intent="error"
    />
  );
}
