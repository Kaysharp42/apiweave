import { z } from "zod"

const id = z.string().min(1)
const hour = z.number().int().min(0).max(23)
const minute = z.number().int().min(0).max(59)

/** When a schedule runs, in this computer's local time. `weekday` counts from 0, Sunday. */
export const ScheduleTimingSchema = z.discriminatedUnion("every", [
  z.object({ every: z.literal("hour"), minute }).strict(),
  z.object({ every: z.literal("day"), hour, minute }).strict(),
  z.object({ every: z.literal("weekday"), hour, minute }).strict(),
  z.object({ every: z.literal("week"), weekday: z.number().int().min(0).max(6), hour, minute }).strict(),
])

/** What one workflow of a scheduled run may send while nobody is there. */
export const ScheduleSecretUseSchema = z
  .object({
    workflowId: id,
    workflowName: z.string(),
    secretNames: z.array(z.string()),
    destinations: z.array(z.string()),
    runsScripts: z.boolean(),
  })
  .strict()

export const ProjectScheduleSchema = z
  .object({
    projectId: id,
    timing: ScheduleTimingSchema,
    environmentId: id.nullable(),
    enabled: z.boolean(),
    /** What the last save allowed. Empty while it is off. */
    allowed: z.array(ScheduleSecretUseSchema.omit({ workflowName: true })),
    /** What would be sent now is not allowed, so the next run is refused. */
    changed: z.boolean(),
    /** Null while it is off. */
    nextAt: z.string().nullable(),
    /** The last time that was not run, until a later one starts: the app was not running, the project was still running, or it could not start. */
    missed: z.object({ at: z.string(), reason: z.enum(["closed", "running", "refused"]) }).strict().nullable(),
  })
  .strict()

export const ScheduleProjectSchema = z.object({ workspaceId: id, projectId: id }).strict()

export const SchedulePreviewSchema = ScheduleProjectSchema.extend({ environmentId: id.nullable() }).strict()

export const ProjectScheduleSaveSchema = SchedulePreviewSchema.extend({
  timing: ScheduleTimingSchema,
  enabled: z.boolean(),
  /** What the preview showed the person. Saving it is their consent. Not read when `enabled` is false. */
  shown: z.array(ScheduleSecretUseSchema),
}).strict()
