export interface WorkflowRowLabels {
  readonly name: string;
  /** Null when no environment is selected for this workflow. */
  readonly environment: string | null;
}
