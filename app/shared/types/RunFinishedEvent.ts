import type { RunIteration } from "./RunIteration"
import type { RunTerminalStatus } from "./RunProgressEvent"

/**
 * One run reaching a terminal status, announced on the unkeyed
 * `apiweave:run-finished` channel. The counterpart of `RunStartedEvent`, with
 * the same identity fields plus the status the run ended in.
 */
export interface RunFinishedEvent {
  readonly runId: string
  readonly workspaceId: string
  readonly workflowId: string
  /** Set when the run is one iteration of a data-driven run. */
  readonly iteration: RunIteration | null
  readonly status: RunTerminalStatus
}
