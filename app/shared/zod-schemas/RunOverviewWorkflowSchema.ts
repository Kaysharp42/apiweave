import { z } from "zod"
import { RunOverviewMarkSchema } from "./RunOverviewMarkSchema"
import { RunOverviewPaceSchema } from "./RunOverviewPaceSchema"
import { TimestampSchema } from "./TimestampSchema"

/** One workflow in a run overview: its recent marks, oldest first, so the newest is last. */
export const RunOverviewWorkflowSchema = z
  .object({
    workflowId: z.string().min(1),
    name: z.string(),
    /** When its newest run started; null when it has never run (in the selected environment). */
    lastRunAt: TimestampSchema.nullable(),
    marks: z.array(RunOverviewMarkSchema),
    pace: RunOverviewPaceSchema,
  })
  .strict()
