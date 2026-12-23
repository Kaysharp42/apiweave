import type { BrowserRerecordScope } from "./BrowserRerecordScope"
import type { WorkflowBrowserSettings } from "./WorkflowBrowserSettings"

/** The recording in progress. There is at most one, app-wide. */
export interface BrowserRecordingStatus {
  readonly recordingId: string
  readonly workspaceId: string
  readonly workflowId: string
  /**
   * `record` from a start address; `rerecord` replaces the steps from
   * `nodeId` on; `record-after` adds steps after `nodeId`, which stays;
   * `repick` picks a new element for `nodeId` and records nothing.
   */
  readonly operation: "record" | "rerecord" | "record-after" | "repick"
  /** The step a re-record, a record-after or a re-pick starts from. */
  readonly nodeId?: string
  /** Where a recording's steps follow: the selected non-frame node, or Start. */
  readonly anchorId?: string
  /** For a re-record, the exact replaced chain current when it started. */
  readonly rerecordScope?: BrowserRerecordScope
  /** The language and time zone the recorded page really had. */
  readonly browser?: WorkflowBrowserSettings | undefined
}
