/** The Watch dialog for one run; closed while `runId` is null. */
export interface RunFilmDialogProps {
  readonly runId: string | null;
  readonly onClose: () => void;
  /** Open the run on the canvas with this node in view. */
  readonly onShowStep: (runId: string, nodeId: string) => void;
}
