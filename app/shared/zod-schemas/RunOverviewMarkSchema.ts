import { z } from "zod"
import { RevisionSchema } from "./RevisionSchema"
import { RunStartedBySchema } from "./RunStartedBySchema"
import { TimestampSchema } from "./TimestampSchema"

/**
 * One mark in a run overview strip.
 *
 * On a workflow, a mark is either one of its runs (a data-driven or load run's
 * iterations counted once), or `skipped`: a project run that stopped before
 * reaching it, which has no run of its own. On a project, a mark is one of its
 * project runs.
 */
export const RunOverviewMarkSchema = z
  .object({
    /** The workflow run to open; null for a project run, and for a workflow a project run never reached. */
    runId: z.string().min(1).nullable(),
    /** The project run this mark belongs to, when it is one or was part of one. */
    projectRunId: z.string().min(1).nullable(),
    status: z.enum(["pending", "running", "completed", "failed", "cancelled", "interrupted", "skipped"]),
    /** Whether the run or project run was started by a person or by the schedule. */
    trigger: z.enum(["manual", "schedule"]),
    /** When it started, or was queued if it has not started yet. */
    at: TimestampSchema,
    durationMs: z.number().int().nonnegative().nullable(),
    environmentId: z.string().min(1).nullable(),
    startedBy: RunStartedBySchema.nullable(),
    /** Why a failed run failed, as stored with it (secrets already masked). */
    failureMessage: z.string().nullable(),
    workflowRev: RevisionSchema.nullable(),
    /** 1 for an ordinary run; how many iterations a data-driven or load run had. */
    iterationCount: z.number().int().positive(),
  })
  .strict()
