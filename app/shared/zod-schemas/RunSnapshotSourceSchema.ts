import { z } from "zod"
import { RunSchema } from "./RunSchema"
import { RunResultSchema } from "./RunResultSchema"

/**
 * The metadata-only run snapshot the MCP run resource reads through
 * `runs.getSnapshot`. Off the MCP tool whitelist — used by the run resource
 * only. `nodeStatuses` stays keyed by node id on purpose so the router's
 * redaction pass treats node ids exactly as it does for `runs.get` (a
 * secret-like id redacts a bare string, a forbidden storage key drops the
 * entry).
 */
export const RunSnapshotSourceSchema = RunSchema
  .pick({
    runId: true,
    workspaceId: true,
    workflowId: true,
    status: true,
    startedAt: true,
    completedAt: true,
    duration: true,
  })
  .extend({
    hasError: z.boolean(),
    nodeStatuses: z.record(
      z.string(),
      z.union([
        z.string(),
        z.object({
          status: z.string().optional(),
          statusCode: z.number().optional(),
        }).strict(),
      ]),
    ),
    results: z.array(
      z.object({
        nodeId: RunResultSchema.shape.nodeId,
        status: RunResultSchema.shape.status,
        duration: RunResultSchema.shape.duration,
        statusCode: z.number().optional(),
        expectedStatus: RunResultSchema.shape.expectedStatus,
      }).strict(),
    ),
  })
  .strict()
