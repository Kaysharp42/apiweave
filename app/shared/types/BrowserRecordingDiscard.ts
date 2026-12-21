/** Identifies the workflow whose recording steps the user discarded. */
export interface BrowserRecordingDiscard {
  readonly workspaceId: string
  readonly workflowId: string
}
