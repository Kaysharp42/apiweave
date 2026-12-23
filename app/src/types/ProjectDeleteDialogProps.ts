/** The one confirmation for deleting a project, from the sidebar or the Projects dialog. */
export interface ProjectDeleteDialogProps {
  open: boolean;
  /**
   * The project's name, quoted in the message where the caller knows it. The
   * Projects dialog deletes by id and does not.
   */
  projectName?: string | undefined;
  onClose: () => void;
  onConfirm: () => void;
}
