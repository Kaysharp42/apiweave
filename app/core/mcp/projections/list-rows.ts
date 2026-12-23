import { z } from "zod"
import { RunHistoryPageSchema, RunIterationSchema, WorkflowSearchPageSchema, WorkflowSummarySchema } from "@shared/zod-schemas"
import type { JsonValue } from "@shared/types/JsonValue"

/**
 * Agent-facing row shapes for the two list reads. The handlers keep returning
 * the full rows — the renderer's Runs tab and workflow list read them over
 * the same IPC path — so the trimming happens here, per projection, after the
 * router has validated and redacted the full result. Not done in
 * `encodeMcpResult`: a `null` there can be meaningful (`collectionId: null`
 * means unassigned).
 */

/**
 * Longest description a search row carries. Descriptions are prose a user can
 * make as long as they like, and on a page of twenty rows they were most of
 * the bytes; the opening is enough to pick a workflow, and `workflows_get`'s
 * outline carries the whole text.
 */
export const SEARCH_DESCRIPTION_MAX_CHARS = 160

/** Search rows drop `workspaceId`: the caller supplied it, so it repeats on every row. */
const McpWorkflowSearchRowSchema = WorkflowSummarySchema.omit({ workspaceId: true }).extend({
  descriptionTruncated: z
    .literal(true)
    .optional()
    .describe("Present when `description` was cut; workflows_get (outline) returns it whole."),
})

export const McpWorkflowSearchPageSchema = WorkflowSearchPageSchema.extend({
  items: z.array(McpWorkflowSearchRowSchema),
})

/** History rows keep what a scan needs; `failedNodes` appears only when there are some.
 * `iteration` appears only on a data-driven or load run's row: the group a
 * load-run iteration belongs to is not agent-started (no createLoad tool), so
 * the marker is how an agent tells "the latest run" from one of its iterations.
 * A load-specific `kind` is not stored on the row, so it is not invented here. */
const McpRunHistoryRowSchema = z.object({
  runId: z.string().min(1),
  status: z.string(),
  startedAt: z.string().nullable(),
  durationMs: z.number().int().nonnegative().nullable(),
  failedNodeCount: z.number().int().nonnegative(),
  failedNodes: z.array(z.string()).optional(),
  iteration: RunIterationSchema.optional(),
})

export const McpRunHistoryPageSchema = RunHistoryPageSchema.extend({
  items: z.array(McpRunHistoryRowSchema),
})

export function projectWorkflowSearchPage(value: unknown): JsonValue {
  const page = WorkflowSearchPageSchema.parse(value)
  return {
    items: page.items.map(({ workspaceId: _workspaceId, description, ...row }) => {
      if (description === null || description.length <= SEARCH_DESCRIPTION_MAX_CHARS) return { ...row, description }
      return { ...row, description: `${description.slice(0, SEARCH_DESCRIPTION_MAX_CHARS).trimEnd()}…`, descriptionTruncated: true }
    }),
    nextCursor: page.nextCursor,
  } as JsonValue
}

export function projectRunHistoryPage(value: unknown): JsonValue {
  const page = RunHistoryPageSchema.parse(value)
  return {
    items: page.items.map((run) => ({
      runId: run.runId,
      status: run.status,
      startedAt: run.startedAt ?? null,
      durationMs: run.duration ?? null,
      failedNodeCount: run.failedNodeCount,
      ...(run.failedNodes.length > 0 ? { failedNodes: run.failedNodes } : {}),
      // Present only on an iteration of a data-driven or load run.
      ...(run.iteration !== null ? { iteration: run.iteration } : {}),
    })),
    nextCursor: page.nextCursor,
  } as JsonValue
}
