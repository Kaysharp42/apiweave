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
    /**
     * The environment `pace` and `latency` are measured in: the requested one,
     * or with every environment requested, the one of the newest call. Null
     * for calls made without an environment. `calls` and `failures` span the
     * whole scope.
     */
    environmentId: z.string().min(1).nullable(),
    pace: RunOperationPaceSchema,
    /** Oldest slot first; only slots with passing samples in the operation's environment are present. */
    latency: z.array(RunOperationLatencySlotSchema),
    /** Nodes that ran this operation (passed or failed) across the recent runs in scope. */
    calls: z.number().int().nonnegative(),
    /** Those whose node status is failed. */
    failures: z.number().int().nonnegative(),
  })
  .strict()
