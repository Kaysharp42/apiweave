import {
  ProjectScheduleSaveSchema,
  SchedulePreviewSchema,
  ScheduleProjectSchema,
} from "@shared/zod-schemas/ProjectScheduleSchema"
import { SCHEDULE_CHANNELS } from "../ipc/channels"
import type { ProjectScheduleService } from "../services/project_schedule_service"
import type { PrivilegedCalls } from "./privileged_calls"

/**
 * A project's schedule. Off the router like network:*: saving one allows
 * secrets to be sent while nobody is there, which is never an agent's call.
 */
export function registerScheduleHandlers(calls: Pick<PrivilegedCalls, "handle">, schedules: ProjectScheduleService): void {
  calls.handle(SCHEDULE_CHANNELS.get, (request: unknown) => {
    const { workspaceId, projectId } = ScheduleProjectSchema.parse(request)
    return schedules.get(workspaceId, projectId)
  })
  calls.handle(SCHEDULE_CHANNELS.preview, (request: unknown) => {
    const { workspaceId, projectId, environmentId } = SchedulePreviewSchema.parse(request)
    return schedules.preview(workspaceId, projectId, environmentId)
  })
  calls.handle(SCHEDULE_CHANNELS.save, (request: unknown) => schedules.save(ProjectScheduleSaveSchema.parse(request)))
  calls.handle(SCHEDULE_CHANNELS.remove, (request: unknown) => {
    const { workspaceId, projectId } = ScheduleProjectSchema.parse(request)
    return schedules.remove(workspaceId, projectId)
  })
}
