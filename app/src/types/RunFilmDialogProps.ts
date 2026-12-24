import type { FilmSource } from "./FilmSource";

/** The Watch dialog; closed while `source` is null. */
export interface RunFilmDialogProps {
  readonly source: FilmSource | null;
  readonly onClose: () => void;
  /** Open the workflow's run on the canvas with this node in view. */
  readonly onShowStep: (workflowId: string, runId: string, nodeId: string) => void;
}
