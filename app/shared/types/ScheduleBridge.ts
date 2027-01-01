import type { ProjectSchedule } from "./ProjectSchedule"
import type { ProjectScheduleSave } from "./ProjectScheduleSave"
import type { ScheduleOpenEvent } from "./ScheduleOpenEvent"
import type { ScheduleSecretUse } from "./ScheduleSecretUse"

/**
 * A project's schedule, exposed by preload as `__APIWEAVE_SCHEDULE__`. Off the
 * router: saving one allows secrets to be sent while nobody is there, which is
 * the person's call and never an agent's.
 */
export type ScheduleBridge = {
  readonly get: (request: { workspaceId: string; projectId: string }) => Promise<ProjectSchedule | null>
  /** The workflows that would send secrets, and what and where. */
  readonly preview: (request: { workspaceId: string; projectId: string; environmentId: string | null }) => Promise<ScheduleSecretUse[]>
  /** Rejected when what would be sent is no longer what `shown` says. */
  readonly save: (request: ProjectScheduleSave) => Promise<ProjectSchedule>
  readonly remove: (request: { workspaceId: string; projectId: string }) => Promise<void>
  readonly onOpen: (callback: (event: ScheduleOpenEvent) => void) => () => void
}
