import { z } from "zod"
import { RevisionSchema } from "./RevisionSchema"
import { RunIterationSchema } from "./RunIterationSchema"
import { RunStartedBySchema } from "./RunStartedBySchema"
import { TimestampSchema } from "./TimestampSchema"

/**
 * One compact run-history row: identity, status, timing, failure counts and
 * the workflow revision it executed. No per-node results, statuses, bodies or
 * variables — history rows stay constant-sized no matter how large the
 * workflow is.
 */
export const RunSummarySchema = z
  .object({
    runId: z.string().min(1),
    workspaceId: z.string().min(1),
    workflowId: z.string().min(1),
    status: z.enum(["pending", "running", "completed", "failed", "cancelled", "interrupted"]),
    trigger: z.enum(["manual", "schedule"]),
    /** Who started the run; null on a run recorded before it was tracked. */
    startedBy: RunStartedBySchema.nullable(),
    startedAt: TimestampSchema.nullable().optional(),
    completedAt: TimestampSchema.nullable().optional(),
    duration: z.number().int().nonnegative().nullable().optional(),
    failedNodes: z.array(z.string().min(1)),
    failedNodeCount: z.number().int().nonnegative(),
    nodeCount: z.number().int().nonnegative(),
    iteration: RunIterationSchema.nullable(),
    /** Set on a rerun: the run whose results and variables it reused. */
    resumeFromRunId: z.string().min(1).nullable(),
    /** The workflow revision this run executed; null on a run recorded before it was tracked. */
    workflowRev: RevisionSchema.nullable(),
    createdAt: TimestampSchema,
    updatedAt: TimestampSchema,
  })
  .strict()
