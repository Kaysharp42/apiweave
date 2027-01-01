import { z } from "zod"
import { RevisionSchema } from "./RevisionSchema"
import { TimestampSchema } from "./TimestampSchema"

/**
 * An edit between two adjacent runs of a workflow, where their recorded
 * workflow revisions differ. The writer and time come only from a retained
 * revision inside the revision interval; when none is retained, or the
 * revisions go backwards, both are null and `approximate` is true. Partial
 * interval coverage is marked `approximate` rather than claimed as exact.
 */
export const RunWorkflowEditMarkerSchema = z
  .object({
    beforeRunId: z.string().min(1),
    afterRunId: z.string().min(1),
    beforeRev: RevisionSchema,
    afterRev: RevisionSchema,
    source: z.string().regex(/^(canvas|home|cloud|git|import|restore|agent:.+)$/).nullable(),
    at: TimestampSchema.nullable(),
    approximate: z.boolean(),
  })
  .strict()
