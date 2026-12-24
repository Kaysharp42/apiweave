import type { StorageSettings } from "../types/StorageSettings"

/** The values Settings › Storage offers, and the only ones main accepts. */
export const STORAGE_LIMIT_CHOICES: { readonly [Key in keyof StorageSettings]: readonly StorageSettings[Key][] } = {
  runsPerWorkflow: [10, 25, 50, 100, 250, 500],
  runMaxAgeDays: [7, 14, 30, 90, null],
  passedScreenshotRuns: [0, 5, 10, 25, null],
  keepFootage: [true, false],
  backupMaxAgeDays: [7, 14, 30, null],
  logMaxAgeDays: [3, 7, 14, 30],
}

export const DEFAULT_STORAGE_SETTINGS: StorageSettings = {
  runsPerWorkflow: 100,
  runMaxAgeDays: null,
  passedScreenshotRuns: 10,
  keepFootage: true,
  backupMaxAgeDays: 14,
  logMaxAgeDays: 14,
}
