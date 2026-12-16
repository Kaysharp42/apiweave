import { z } from "zod"
import { RunOperationLatencySlotSchema } from "./RunOperationLatencySlotSchema"
import { RunOperationPaceSchema } from "./RunOperationPaceSchema"
import { RunOperationWorkflowSchema } from "./RunOperationWorkflowSchema"

/**
 * One API operation observed in a workspace's recent runs: identity, the
 * workflows that call it, latency per 3-hour slot over the last 7 days, pace
 * and call/failure counts. No request or response data.
 */
export const RunOperationSchema = z
  .object({
    /** Upper-case HTTP method. */
    method: z.string().min(1),
    /** Normalised path template: scheme, host and base prefix dropped, variables kept as `{name}`. */
    path: z.string().min(1),
    /** Display label, `METHOD /path`. */
    label: z.string().min(1),
    workflows: z.array(RunOperationWorkflowSchema),
    pace: RunOperationPaceSchema,
    /** Oldest slot first; only slots with passing samples in the operation's environment are present. */
    latency: z.array(RunOperationLatencySlotSchema),
    /** Node results for this operation across the recent runs in scope. */
    calls: z.number().int().nonnegative(),
    /** Those whose node status is failed. */
    failures: z.number().int().nonnegative(),
  })
  .strict()
