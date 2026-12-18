import { z } from "zod"
import { RunnerNodeStatusSchema } from "./RunnerNodeStatusSchema"

/** One step in a displayed workflow run: timing and status only, never request or response evidence. */
export const RunWorkflowStepSchema = z
  .object({
    nodeId: z.string().min(1),
    status: RunnerNodeStatusSchema,
    durationMs: z.number().nonnegative(),
    /** 0-based completion order within the run. */
    order: z.number().int().nonnegative(),
    /** Per-node median over the same environment's 7-day passing runs; null with fewer than 3 passing samples. */
    usualMs: z.number().nonnegative().nullable(),
  })
  .strict()
