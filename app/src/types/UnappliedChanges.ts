/** What an open editor or form holds that nothing has applied or saved. */
export interface UnappliedChanges {
  readonly workspaceId: string;
  readonly isUnapplied: () => boolean;
  /** For what has to close when another branch's records take its place. */
  readonly close?: {
    /** Set by an editor over a workflow's canvas, which stays open while clean. */
    readonly workflowId?: string;
    /** Set by a form: what its lost changes were to. */
    readonly name?: () => string;
    /** A form's: whether the record it was opened on reads differently now. */
    readonly changed?: () => Promise<boolean>;
    /** Close without applying or saving. */
    readonly discard: () => void;
  };
}
