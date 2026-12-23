/** How long run history, screenshots, backups and logs are kept. `null` means no limit. */
export type StorageSettings = {
  /** Newest runs kept per workflow; a data-driven or load run counts once. */
  readonly runsPerWorkflow: number
  readonly runMaxAgeDays: number | null
  /** Newest runs per workflow that keep their passed steps' screenshots; 0 keeps none. Failed steps' always stay with their run. */
  readonly passedScreenshotRuns: number | null
  readonly backupMaxAgeDays: number | null
  readonly logMaxAgeDays: number
}
