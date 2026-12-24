import { z } from "zod"
import { RunFilmStepSchema } from "./RunFilmStepSchema"
import { TimestampSchema } from "./TimestampSchema"

/** A finished run told as a list of steps: what the Watch dialog plays. */
export const RunFilmSchema = z
  .object({
    runId: z.string().min(1),
    workflowId: z.string().min(1),
    workflowName: z.string().min(1),
    environmentName: z.string().nullable(),
    status: z.enum(["completed", "failed", "cancelled", "interrupted"]),
    startedAt: TimestampSchema.nullable(),
    durationMs: z.number().int().nonnegative().nullable(),
    /** The steps that ran, in the order they started, then the ones that did not. */
    steps: z.array(RunFilmStepSchema),
    /** Why the run did not complete, when no step says so. */
    note: z.string().nullable(),
    /** False when the version that ran is no longer kept: steps that did not run and expected values are then unknown. */
    versionKept: z.boolean(),
  })
  .strict()
