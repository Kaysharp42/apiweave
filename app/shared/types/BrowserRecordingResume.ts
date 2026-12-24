import type { BrowserRecordingStatus } from "./BrowserRecordingStatus"
import type { SequencedRecordedStep } from "./SequencedRecordedStep"

/** The answer to `recordingStatus()`: what is running, or the steps still waiting to be saved. */
export interface BrowserRecordingResume {
  readonly status: BrowserRecordingStatus
  /** False once `ended` was published: nothing more will come, only unconfirmed steps remain. */
  readonly active: boolean
  /** Steps whose latest config is not acknowledged yet, in first-arrival order, latest config each. */
  readonly steps: readonly SequencedRecordedStep[]
  readonly lastSeq: number
  /**
   * Step IDs whose first publication was acknowledged, in first-arrival order.
   * A step stays in this list when a later config for it is still unacknowledged.
   */
  readonly acknowledgedStepIds: readonly string[]
}
