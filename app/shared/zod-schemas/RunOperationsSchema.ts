import { z } from "zod"
import { RunOperationSchema } from "./RunOperationSchema"

/**
 * A workspace's API operations by recent-call activity, newest observed call
 * first. Built from the newest runs per workflow (capped like the overview),
 * latency slots and the usual baseline over the last 7 days, in the selected
 * environment (with the same default and all-environments semantics as the
 * run overview).
 */
export const RunOperationsSchema = z
  .object({
    workspaceId: z.string().min(1),
    /** The environment the report is filtered to; null when it covers every environment. */
    environmentId: z.string().min(1).nullable(),
    /** The environment with the most runs in the last 7 days, which an unfiltered request defaults to; null when none ran one. */
    defaultEnvironmentId: z.string().min(1).nullable(),
    operations: z.array(RunOperationSchema),
  })
  .strict()
