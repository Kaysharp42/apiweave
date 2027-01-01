/** The person clicked the notification of a failed scheduled run: the window opens that project. */
export interface ScheduleOpenEvent {
  readonly workspaceSlug: string
  readonly projectId: string
}
