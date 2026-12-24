import { z } from "zod"
import { RunFilmPartSchema } from "./RunFilmPartSchema"
import { RunFilmStepSchema } from "./RunFilmStepSchema"
import { TimestampSchema } from "./TimestampSchema"

/** A finished run, or a finished project run, told as a list of steps: what the Watch dialog plays. */
export const RunFilmSchema = z
  .object({
    /** The run's id, or the project run's. */
    id: z.string().min(1),
    /** The workflow's name, or the project's. */
    title: z.string().min(1),
    /** The project's name; null for the film of one run. */
    project: z.string().min(1).nullable(),
    parts: z.array(RunFilmPartSchema).min(1),
    environmentName: z.string().nullable(),
    status: z.enum(["completed", "failed", "cancelled", "interrupted"]),
    startedAt: TimestampSchema.nullable(),
    durationMs: z.number().int().nonnegative().nullable(),
    /** Part by part: the steps that ran, in the order they started, then the ones that did not. */
    steps: z.array(RunFilmStepSchema),
    /** Why the run did not complete, when no step says so. */
    note: z.string().nullable(),
    /** False when the version that ran is no longer kept: steps that did not run and expected values are then unknown. */
    versionKept: z.boolean(),
  })
  .strict()
