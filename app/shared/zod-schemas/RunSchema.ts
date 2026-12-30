import { z } from "zod"
import { RunJsonValueSchema } from "./RunJsonValueSchema"
import { RevisionSchema } from "./RevisionSchema"
import { ResolvedSecretInfoSchema } from "./ResolvedSecretInfoSchema"
import { RunIterationSchema } from "./RunIterationSchema"
import { RunResultSchema } from "./RunResultSchema"
import { RunStartedBySchema } from "./RunStartedBySchema"
import { TimestampSchema } from "./TimestampSchema"

export const RunSchema = z
  .object({
    runId: z.string().min(1),
    workspaceId: z.string().min(1),
    workflowId: z.string().min(1),
    selectedEnvironmentId: z.string().nullable().optional(),
    status: z.enum(["pending", "running", "completed", "failed", "cancelled", "interrupted"]),
    /** Set on a running run that waits for a person's answer: the host's words, which may be empty. Never stored. */
    waitingFor: z.string().optional(),
    trigger: z.enum(["manual", "schedule"]),
    /** Who started the run: the user, an agent, a project run or a calling run. Null on a run recorded before it was tracked. */
    startedBy: RunStartedBySchema.nullable().optional(),
    variables: z.record(z.string(), RunJsonValueSchema).default({}),
    results: z.array(RunResultSchema).default([]),
    startedAt: TimestampSchema.nullable().optional(),
    completedAt: TimestampSchema.nullable().optional(),
    duration: z.number().int().nonnegative().nullable().optional(),
    error: z.string().nullable().optional(),
    failedNodes: z.array(z.string()).nullable().optional(),
    failureMessage: z.string().nullable().optional(),
    nodeStatuses: z.record(z.string(), RunJsonValueSchema).default({}),
    resumeFromRunId: z.string().nullable().optional(),
    resumeFromNodeIds: z.array(z.string()).nullable().optional(),
    resumeMode: z.enum(["single", "all-failed"]).nullable().optional(),
    resolvedSecrets: z.array(ResolvedSecretInfoSchema).optional(),
    /** Set when the run is one iteration of a data-driven run. */
    iteration: RunIterationSchema.nullable().optional(),
    /** The workflow revision this run executed, recorded when it starts; null until then, and for runs recorded before it was tracked. */
    workflowRev: RevisionSchema.nullable().optional(),
    rev: RevisionSchema,
    createdAt: TimestampSchema,
    updatedAt: TimestampSchema,
  })
  .strict()
